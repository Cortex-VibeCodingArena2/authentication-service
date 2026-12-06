import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

test('entry point publishes its listening port, serves requests, and shuts down on SIGTERM', { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'auth-server-'));
  const portFile = join(dir, 'port');
  const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: '0', PORT_FILE: portFile, DEMO_LOGIN: 'false', COOKIE_DOMAIN: '',
      DATABASE_URL: 'postgresql://127.0.0.1/auth_test',
      BETTER_AUTH_URL: 'http://127.0.0.1', FRONTEND_URL: 'http://127.0.0.1:5173',
      BETTER_AUTH_SECRET: 'test-secret-'.repeat(4), GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const exited = once(child, 'close');
  t.after(async () => {
    child.kill('SIGKILL');
    try {
      await exited;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  let port: string | undefined;
  while (!port) {
    assert.equal(child.exitCode, null, 'authentication service stopped before listening');
    assert.equal(child.signalCode, null, 'authentication service was interrupted before listening');
    try {
      port = await readFile(portFile, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (!port) await delay(25, undefined, { signal: t.signal });
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const health = await fetch(`${baseUrl}/healthz`, { signal: t.signal });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const session = await fetch(`${baseUrl}/api/auth/get-session`, { signal: t.signal });
  assert.equal(session.status, 200);
  assert.equal(await session.json(), null);

  assert.ok(child.kill('SIGTERM'));
  assert.deepEqual(await exited, [0, null]);
});
