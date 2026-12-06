import type { BetterAuthOptions } from 'better-auth';
import { jwt } from 'better-auth/plugins';
import type { z } from 'zod';
import { resolveCookiePrefix, resolveSharedCookieDomain } from './cookie-domain.js';
import type { authEnv } from './env.js';

export type AuthEnv = z.infer<typeof authEnv>;

export function buildAuthOptions(
  env: AuthEnv,
  database: BetterAuthOptions['database'],
) {
  const cookieDomain = resolveSharedCookieDomain(env.BETTER_AUTH_URL, env.FRONTEND_URL, env.COOKIE_DOMAIN);
  const cookiePrefix = resolveCookiePrefix(env.BETTER_AUTH_URL, cookieDomain);

  return {
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database,
    trustedOrigins: [env.BETTER_AUTH_URL, env.FRONTEND_URL],
    disabledPaths: ['/get-access-token', '/refresh-token', '/account-info'],
    telemetry: { enabled: false },
    logger: { disabled: true },
    advanced: {
      useSecureCookies: env.BETTER_AUTH_URL.startsWith('https:'),
      ipAddress: { ipAddressHeaders: ['x-forwarded-for'] },
      ...(cookieDomain
        ? {
            cookiePrefix,
            crossSubDomainCookies: { enabled: true, domain: cookieDomain },
          }
        : {}),
    },
    // Activé seulement pour la connexion démo : pas d'inscription, mot de passe tiré au démarrage (demo-login.ts).
    emailAndPassword: { enabled: env.DEMO_LOGIN, disableSignUp: true },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'collaborateur',
          input: false,
        },
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: { enabled: false },
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        includeGrantedScopes: false,
      },
    },
    plugins: [jwt({
      jwks: {
        keyPairConfig: { alg: 'EdDSA', crv: 'Ed25519' },
        rotationInterval: 30 * 24 * 60 * 60,
        gracePeriod: 24 * 60 * 60,
      },
      jwt: {
        issuer: env.BETTER_AUTH_URL,
        audience: env.JWT_AUDIENCE,
        expirationTime: '5m',
        definePayload: ({ user }: { user: { id: string; email?: string; role?: string } }) => ({
          sub: user.id,
          ...(user.email ? { email: user.email } : {}),
          role: typeof user.role === 'string' && user.role ? user.role : 'collaborateur',
        }),
      },
      disableSettingJwtHeader: true,
    })],
  } satisfies BetterAuthOptions;
}
