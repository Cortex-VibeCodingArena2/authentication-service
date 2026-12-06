import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createApp } from '../src/app.js';
import { buildAuthOptions } from '../src/auth-config.js';
import { resolveCookiePrefix, resolveSharedCookieDomain } from '../src/cookie-domain.js';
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
  const getRes = await fetch(`${baseUrl}/api/auth/get-session`);
  assert.equal(getRes.status, 201);
  assert.deepEqual(await getRes.json(), { ok: true });
  assert.deepEqual(seen, [
    { method: 'POST', path: '/api/auth/sign-in?next=%2F', body: '{"provider":"google"}' },
    { method: 'GET', path: '/api/auth/get-session', body: '' },
  ]);
  assert.equal((await fetch(`${baseUrl}/readyz`)).status, 200);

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
    BETTER_AUTH_URL: 'https://api.ajna.example',
    FRONTEND_URL: 'https://ajna.example',
    BETTER_AUTH_SECRET: 'a'.repeat(32),
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsec',
  });
  const httpsOpts = buildAuthOptions(httpsEnv, fakeDb);
  assert.equal(httpsOpts.basePath, '/api/auth');
  assert.deepEqual(httpsOpts.trustedOrigins, ['https://api.ajna.example', 'https://ajna.example']);
  assert.deepEqual(httpsOpts.disabledPaths, ['/get-access-token', '/refresh-token', '/account-info']);
  assert.equal(httpsOpts.telemetry?.enabled, false);
  assert.equal(httpsOpts.advanced?.useSecureCookies, true);
  assert.equal(httpsOpts.emailAndPassword?.enabled, false);
  assert.equal(httpsOpts.account?.encryptOAuthTokens, true);
  assert.equal(httpsOpts.account?.accountLinking?.enabled, false);
  assert.equal(httpsOpts.socialProviders?.google.includeGrantedScopes, false);
  assert.deepEqual(httpsOpts.advanced?.crossSubDomainCookies, { enabled: true, domain: 'ajna.example' });
  assert.equal(httpsOpts.advanced?.cookiePrefix, 'better-auth-api');

  const jwt = httpsOpts.plugins[0]?.options?.jwt;
  assert.equal(jwt?.issuer, httpsEnv.BETTER_AUTH_URL);
  assert.equal(jwt?.audience, httpsEnv.JWT_AUDIENCE);
  const definePayload = jwt?.definePayload;
  assert.ok(definePayload);
  assert.deepEqual(definePayload({ user: { id: 'alice', email: 'alice@example.test', role: 'finance' } }), {
    sub: 'alice', email: 'alice@example.test', role: 'finance',
  });
  assert.deepEqual(definePayload({ user: { id: 'bob', role: '' } }), { sub: 'bob', role: 'collaborateur' });
  assert.deepEqual(definePayload({ user: { id: 'carol' } }), { sub: 'carol', role: 'collaborateur' });

  const localEnv = authEnv.parse({
    BETTER_AUTH_URL: 'http://localhost:8080',
    FRONTEND_URL: 'http://localhost:5173',
    BETTER_AUTH_SECRET: 'b'.repeat(32),
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsec',
  });
  const localOpts = buildAuthOptions(localEnv, fakeDb);
  assert.equal(localOpts.advanced?.useSecureCookies, false);
  assert.equal(localOpts.advanced?.crossSubDomainCookies, undefined);
  assert.equal(localOpts.advanced?.cookiePrefix, undefined);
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

test('sessions and accounts index their user IDs and cascade user deletion', () => {
  for (const table of [session, account]) {
    const { indexes, foreignKeys } = getTableConfig(table);
    assert.equal(indexes.length, 1);
    const [indexedColumn] = indexes[0]?.config.columns ?? [];
    assert.ok(indexedColumn && 'name' in indexedColumn);
    assert.equal(indexedColumn.name, 'user_id');
    assert.equal(foreignKeys.length, 1);
    const [foreignKey] = foreignKeys;
    assert.ok(foreignKey);
    const { columns, foreignColumns } = foreignKey.reference();
    assert.deepEqual(columns, [table.userId]);
    assert.deepEqual(foreignColumns, [user.id]);
    assert.equal(foreignKey.onDelete, 'cascade');
  }
  assert.deepEqual(getTableConfig(verification).indexes.map(({ config }) => config.name), ['verification_identifier_idx']);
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
      company: { name: 'Ajna', domain: 'ajna.fr' },
      accounts: [{ id: 'claire', name: 'Claire Laurent', email: 'claire@ajna.fr', role: 'finance', service: 'Finance' }],
    }),
  });
  for (const body of ['{', 'null', '{"userId":42}', '{"userId":"../x"}']) {
    const response = await on.request('/api/auth/demo/sign-in', { method: 'POST', body });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_request' });
  }
  assert.deepEqual(calls, []);
  assert.equal((await on.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"claire"}' })).status, 204);
  assert.equal((await on.request('/api/auth/demo/sign-in', { method: 'POST', body: '{"userId":"jean-luc"}' })).status, 204);
  assert.deepEqual(calls, ['claire', 'jean-luc']);

  const accountsOff = await off.request('/api/auth/demo/accounts');
  assert.equal(accountsOff.status, 418);
  const accountsOn = await on.request('/api/auth/demo/accounts');
  assert.equal(accountsOn.status, 200);
  assert.deepEqual(await accountsOn.json(), {
    company: { name: 'Ajna', domain: 'ajna.fr' },
    accounts: [{ id: 'claire', name: 'Claire Laurent', email: 'claire@ajna.fr', role: 'finance', service: 'Finance' }],
  });
});

test('resolves shared cookie domain and env-scoped cookie prefix across sibling subdomains', () => {
  assert.equal(
    resolveSharedCookieDomain('https://api-ajna-dev.midmac.fr', 'https://ajna-dev.midmac.fr'),
    'midmac.fr',
  );
  assert.equal(
    resolveSharedCookieDomain('https://api-ajna.midmac.fr', 'https://ajna.midmac.fr'),
    'midmac.fr',
  );
  assert.equal(
    resolveCookiePrefix('https://api-ajna-dev.midmac.fr', 'midmac.fr'),
    'better-auth-api-ajna-dev',
  );
  assert.equal(
    resolveCookiePrefix('https://api-ajna.midmac.fr', 'midmac.fr'),
    'better-auth-api-ajna',
  );
  assert.equal(resolveSharedCookieDomain('http://localhost:8080', 'http://localhost:5173'), undefined);
  assert.equal(resolveSharedCookieDomain('http://127.0.0.1:8080', 'http://127.0.0.1:3000'), undefined);
  assert.equal(resolveSharedCookieDomain('https://api.workers.dev', 'https://app.workers.dev'), undefined);
  assert.equal(resolveSharedCookieDomain('https://api.foo.com', 'https://app.bar.org'), undefined);
  assert.equal(
    resolveSharedCookieDomain('https://api.foo.co.uk', 'https://app.foo.co.uk', '.foo.co.uk'),
    'foo.co.uk',
  );
});

test('normalizes explicit cookie domains and trims separators from cookie prefixes', () => {
  const primary = 'https://api.example.test';
  const secondary = 'https://app.example.test';
  assert.equal(resolveSharedCookieDomain(primary, secondary, '  ...EXAMPLE.TEST....  '), 'example.test');
  assert.equal(resolveSharedCookieDomain(primary, secondary, '...'), undefined);
  assert.equal(resolveSharedCookieDomain('http://[::1]:8080', 'http://[::2]:5173'), undefined);
  assert.equal(resolveCookiePrefix('https://--api-dev--.example.test', 'example.test'), 'better-auth-api-dev');
  assert.equal(resolveCookiePrefix('https://----.example.test', 'example.test'), 'better-auth');
  assert.equal(resolveCookiePrefix('https://api.dev.example.test', 'example.test'), 'better-auth-api-dev');
  assert.equal(resolveCookiePrefix(primary, 'other.test'), 'better-auth-api-example-test');
});

test('OAuth state cookie is scoped to the shared parent domain so callback accepts it across subdomains', async () => {
  const db = memoryAdapter({ user: [], session: [], account: [], verification: [], jwks: [] });
  const devEnv = authEnv.parse({
    BETTER_AUTH_URL: 'https://api-ajna-dev.midmac.fr',
    FRONTEND_URL: 'https://ajna-dev.midmac.fr',
    BETTER_AUTH_SECRET: 'c'.repeat(32),
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsec',
  });
  const authInstance = betterAuth(buildAuthOptions(devEnv, db));

  const initRes = await authInstance.handler(
    new Request('https://api-ajna-dev.midmac.fr/api/auth/sign-in/social', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://ajna-dev.midmac.fr',
      },
      body: JSON.stringify({
        provider: 'google',
        callbackURL: 'https://ajna-dev.midmac.fr/',
        errorCallbackURL: 'https://ajna-dev.midmac.fr/',
      }),
    }),
  );

  assert.equal(initRes.status, 200);
  const cookies = initRes.headers.getSetCookie();
  const stateSetCookie = cookies.find((c) => c.startsWith('__Secure-better-auth-api-ajna-dev.state='));
  assert.ok(stateSetCookie, `Expected env-scoped state cookie, got: ${cookies.join(' | ')}`);
  assert.match(stateSetCookie, /;\s*Domain=midmac\.fr(?:;|$)/i);
  assert.match(stateSetCookie, /;\s*Secure(?:;|$)/i);
  assert.match(stateSetCookie, /;\s*HttpOnly(?:;|$)/i);

  const payload = (await initRes.json()) as { url: string };
  const state = new URL(payload.url).searchParams.get('state');
  assert.ok(state);
  const stateCookiePair = stateSetCookie.split(';')[0]!;

  // Simulate Google redirecting back to api-ajna-dev.midmac.fr with the domain cookie attached.
  const callbackRes = await authInstance.handler(
    new Request(`https://api-ajna-dev.midmac.fr/api/auth/callback/google?state=${state}&error=access_denied`, {
      method: 'GET',
      headers: { cookie: stateCookiePair },
    }),
  );
  assert.equal(callbackRes.status, 302);
  // Proves state cookie validation succeeded (error is access_denied, not state_mismatch).
  assert.equal(callbackRes.headers.get('location'), 'https://ajna-dev.midmac.fr/?error=access_denied');
});
