import { Hono } from 'hono';

export interface AuthAppDeps {
  checkReady: () => Promise<unknown>;
  handleAuth: (request: Request) => Promise<Response> | Response;
  isDraining?: () => boolean;
  /** Connexion aux comptes de démo, présente seulement si DEMO_LOGIN=true. */
  demoSignIn?: (userId: string, headers: Headers) => Promise<Response>;
}

export function createApp({ checkReady, handleAuth, isDraining = () => false, demoSignIn }: AuthAppDeps) {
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
  if (demoSignIn) {
    app.post('/api/auth/demo/sign-in', async (c) => {
      const body = (await c.req.json().catch(() => null)) as { userId?: unknown } | null;
      const userId = typeof body?.userId === 'string' ? body.userId : '';
      if (!/^[a-z]{1,32}$/.test(userId)) return c.json({ error: 'invalid_request' }, 400);
      return demoSignIn(userId, c.req.raw.headers);
    });
  }
  app.on(['GET', 'POST'], '/api/auth/*', (c) => handleAuth(c.req.raw));
  app.onError((_error, c) => {
    console.error('Authentication request failed');
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
