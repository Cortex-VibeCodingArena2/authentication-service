import { Hono } from 'hono';

export interface AuthAppDeps {
  checkReady: () => Promise<unknown>;
  handleAuth: (request: Request) => Promise<Response> | Response;
  isDraining?: () => boolean;
}

export function createApp({ checkReady, handleAuth, isDraining = () => false }: AuthAppDeps) {
  const app = new Hono();

  app.get('/healthz', (c) => c.json({ status: 'ok' }));
  app.get('/readyz', async (c) => {
    if (!isDraining()) {
      try {
        await checkReady();
        return c.json({ status: 'ready' });
      } catch {
        // The database can be briefly unavailable during startup or failover.
      }
    }
    return c.json({ status: 'not ready' }, 503);
  });
  app.on(['GET', 'POST'], '/api/auth/*', (c) => handleAuth(c.req.raw));
  app.onError((_error, c) => {
    console.error('Authentication request failed');
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
