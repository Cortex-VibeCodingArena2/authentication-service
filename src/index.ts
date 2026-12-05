import { writeFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { auth, env } from './auth.js';
import { pool } from './db/index.js';

const app = new Hono();
let draining = false;

app.get('/healthz', (c) => c.json({ status: 'ok' }));
app.get('/readyz', async (c) => {
  if (!draining) {
    try {
      await pool.query('SELECT 1');
      return c.json({ status: 'ready' });
    } catch {
      // The database can be briefly unavailable during startup or failover.
    }
  }
  return c.json({ status: 'not ready' }, 503);
});
app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
app.onError((_error, c) => {
  console.error('Authentication request failed');
  return c.json({ error: 'internal_error' }, 500);
});

const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, (info) => {
  if (env.PORT_FILE) writeFileSync(env.PORT_FILE, String(info.port));
});
function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => process.exit(1), 15_000).unref();
  server.close(async (error) => {
    try {
      await pool.end();
      if (error) process.exitCode = 1;
    } catch {
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
