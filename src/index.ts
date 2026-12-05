import { writeFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { auth, env } from './auth.js';
import { loadDemoAccounts, loadDemoCompany } from './db/demo-accounts.js';
import { pool } from './db/index.js';
import { createDemoSignIn } from './demo-login.js';

let draining = false;
const app = createApp({
  checkReady: () => pool.query('SELECT 1'),
  handleAuth: (request) => auth.handler(request),
  isDraining: () => draining,
  ...(env.DEMO_LOGIN
    ? {
        demoSignIn: await createDemoSignIn(),
        demoAccounts: () => ({ accounts: loadDemoAccounts(), company: loadDemoCompany() }),
      }
    : {}),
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
