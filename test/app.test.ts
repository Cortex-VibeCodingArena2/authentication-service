import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { getTableName } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { buildAuthOptions } from '../src/auth-config.js';
import { account, jwks, session, user, verification } from '../src/db/schema.js';
import { authEnv } from '../src/env.js';

async function listen(t: TestContext, fetchHandler: Parameters<typeof serve>[0]['fetch']) {
  const server = serve({ fetch: fetchHandler, hostname: '127.0.0.1', port: 0 });
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('healthz, readyz, and draining state behave consistently', async (t) => {
  let dbHealthy = true;
  let draining = false;
  const app = createApp({
    checkReady: async () => {
      if (!dbHealthy) throw new Error('db down');
    },
    handleAuth: () => new Response('ok'),
    isDraining: () => draining,
  });
  const baseUrl = await listen(t, app.fetch);

  const healthOk = await fetch(`${baseUrl}/healthz`);
  assert.equal(healthOk.status, 200);
  assert.deepEqual(await healthOk.json(), { status: 'ok' });

  const readyOk = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyOk.status, 200);
  assert.deepEqual(await readyOk.json(), { status: 'ready' });

  dbHealthy = false;
  const readyFail = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyFail.status, 503);
  assert.deepEqual(await readyFail.json(), { status: 'not ready' });

  dbHealthy = true;
  draining = true;
  const readyDraining = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyDraining.status, 503);
  assert.equal((await fetch(`${baseUrl}/healthz`)).status, 200);
});

test('auth routes forward GET/POST to handler, reject unsupported methods, and mask internal errors', async (t) => {
  const seen: { method: string; path: string; body: string }[] = [];
  const app = createApp({
    checkReady: async () => {},
    handleAuth: async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith('/boom')) {
        throw new Error('sensitive db error');
      }
      seen.push({ method: request.method, path: url.pathname + url.search, body: await request.text() });
      return new Response(JSON.stringify({ ok: true }), {
        status: 201,
        headers: { 'content-type': 'application/json', 'x-auth-custom': 'yes' },
      });
    },
  });
  const baseUrl = await listen(t, app.fetch);

  const postRes = await fetch(`${baseUrl}/api/auth/sign-in?next=%2F`, {
    method: 'POST',
    body: '{"provider":"google"}',
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(postRes.status, 201);
  assert.equal(postRes.headers.get('x-auth-custom'), 'yes');
  assert.deepEqual(await postRes.json(), { ok: true });
  assert.deepEqual(seen, [{ method: 'POST', path: '/api/auth/sign-in?next=%2F', body: '{"provider":"google"}' }]);

  const putRes = await fetch(`${baseUrl}/api/auth/sign-in`, { method: 'PUT' });
  assert.equal(putRes.status, 404);

  const origError = console.error;
  console.error = () => {};
  try {
    const errRes = await fetch(`${baseUrl}/api/auth/boom`);
    assert.equal(errRes.status, 500);
    assert.deepEqual(await errRes.json(), { error: 'internal_error' });
  } finally {
    console.error = origError;
  }
});

test('buildAuthOptions enforces security hardening and Drizzle schema exposes expected tables', () => {
  const fakeDb = {} as Parameters<typeof buildAuthOptions>[1];
  const httpsEnv = authEnv.parse({
    BETTER_AUTH_URL: 'https://api.cortex.example',
    FRONTEND_URL: 'https://cortex.example',
    BETTER_AUTH_SECRET: 'a'.repeat(32),
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsec',
  });
  const httpsOpts = buildAuthOptions(httpsEnv, fakeDb);
  assert.equal(httpsOpts.basePath, '/api/auth');
  assert.deepEqual(httpsOpts.trustedOrigins, ['https://api.cortex.example', 'https://cortex.example']);
  assert.deepEqual(httpsOpts.disabledPaths, ['/get-access-token', '/refresh-token', '/account-info']);
  assert.equal(httpsOpts.telemetry?.enabled, false);
  assert.equal(httpsOpts.advanced?.useSecureCookies, true);
  assert.equal(httpsOpts.emailAndPassword?.enabled, false);
  assert.equal(httpsOpts.account?.encryptOAuthTokens, true);
  assert.equal(httpsOpts.account?.accountLinking?.enabled, false);
  assert.equal(httpsOpts.socialProviders?.google.includeGrantedScopes, false);

  const localEnv = authEnv.parse({
    BETTER_AUTH_URL: 'http://localhost:8080',
    FRONTEND_URL: 'http://localhost:5173',
    BETTER_AUTH_SECRET: 'b'.repeat(32),
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsec',
  });
  const localOpts = buildAuthOptions(localEnv, fakeDb);
  assert.equal(localOpts.advanced?.useSecureCookies, false);
  assert.equal(localOpts.emailAndPassword?.enabled, false);

  const demoOpts = buildAuthOptions(authEnv.parse({ ...localEnv, DEMO_LOGIN: 'true' }), fakeDb);
  assert.equal(demoOpts.emailAndPassword?.enabled, true);
  assert.equal(demoOpts.emailAndPassword?.disableSignUp, true);
  assert.equal(localOpts.user?.additionalFields?.role?.input, false);
  assert.equal(localOpts.user?.additionalFields?.role?.defaultValue, 'collaborateur');

  assert.equal(getTableName(user), 'user');
  assert.equal('role' in user, true);
  assert.equal(getTableName(session), 'session');
  assert.equal(getTableName(account), 'account');
  assert.equal(getTableName(verification), 'verification');
  assert.equal(getTableName(jwks), 'jwks');
});

test('demo sign-in route is mounted only when provided and validates the id', async () => {
  const calls: string[] = [];
  const deps = { checkReady: async () => undefined, handleAuth: () => new Response('auth', { status: 418 }) };
  const off = createApp(deps);
  assert.equal((await off.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"claire"}' })).status, 418);

  const on = createApp({
    ...deps,
    demoSignIn: async (id) => { calls.push(id); return new Response(null, { status: 204 }); },
    demoAccounts: () => ({
      company: { name: 'Cortex Demo', domain: 'cortex-demo.fr' },
      accounts: [{ id: 'claire', name: 'Claire Laurent', email: 'claire@cortex-demo.fr', role: 'finance', service: 'Finance' }],
    }),
  });
  assert.equal((await on.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"../x"}' })).status, 400);
  assert.equal((await on.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"claire"}' })).status, 204);
  assert.equal((await on.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"jean-luc"}' })).status, 204);
  assert.deepEqual(calls, ['claire', 'jean-luc']);

  const accountsOff = await off.request('/api/auth/demo/accounts');
  assert.equal(accountsOff.status, 418);
  const accountsOn = await on.request('/api/auth/demo/accounts');
  assert.equal(accountsOn.status, 200);
  assert.deepEqual(await accountsOn.json(), {
    company: { name: 'Cortex Demo', domain: 'cortex-demo.fr' },
    accounts: [{ id: 'claire', name: 'Claire Laurent', email: 'claire@cortex-demo.fr', role: 'finance', service: 'Finance' }],
  });
});
