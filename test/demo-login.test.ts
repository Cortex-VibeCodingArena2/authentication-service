import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('demo sign-in creates credentials only for seeded personas and delegates session creation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'auth-demo-login-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = {
    HOST: '127.0.0.1', PORT: '0', DEMO_DATA_DIR: dir, DEMO_LOGIN: 'true',
    DATABASE_URL: 'postgresql://127.0.0.1/auth_test',
    BETTER_AUTH_URL: 'https://auth.example.test', FRONTEND_URL: 'https://frontend.example.test',
    BETTER_AUTH_SECRET: 'test-secret-'.repeat(4), GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  } });
  await writeFile(join(dir, 'personas.json'), JSON.stringify([
    { id: 'alice', name: 'Alice', email: 'alice@example.test', role: 'finance' },
    { id: 'bob', name: 'Bob', email: 'bob@example.test', role: 'tech' },
  ]));

  const { auth } = await import('../src/auth.js');
  const { pool } = await import('../src/db/index.js');
  const { createDemoSignIn } = await import('../src/demo-login.js');
  t.after(() => pool.end());
  const query = t.mock.method(pool, 'query', async ({ text }: { text: string }, values: unknown[]) => {
    if (text.startsWith('select')) {
      assert.deepEqual(values, ['alice', 'bob']);
      return { rows: [['alice', 'alice@example.test']] };
    }
    assert.match(text, /^insert into "account"/);
    assert.ok(values.includes('demo-alice'));
    assert.ok(values.includes('credential'));
    return { rows: [] };
  });
  const headers = new Headers({ origin: env.FRONTEND_URL });
  const signIn = t.mock.method(auth.api, 'signInEmail', async (input: { body: { email: string; password: string }; headers: Headers; asResponse: boolean }) => {
    assert.equal(input.body.email, 'alice@example.test');
    assert.ok(input.body.password.length >= 24);
    assert.equal(input.headers, headers);
    assert.equal(input.asResponse, true);
    return new Response(null, { status: 204 });
  });
  const demoSignIn = await createDemoSignIn();
  assert.equal(query.mock.callCount(), 2);
  const unknown = await demoSignIn('bob', headers);
  assert.equal(unknown.status, 404);
  assert.equal(signIn.mock.callCount(), 0);
  assert.equal((await demoSignIn('alice', headers)).status, 204);
  assert.equal(signIn.mock.callCount(), 1);
});
