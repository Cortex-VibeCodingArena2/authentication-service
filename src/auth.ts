import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { jwt } from 'better-auth/plugins';
import { db } from './db/index.js';
import * as schema from './db/schema.js';
import { authEnv } from './env.js';

export const env = authEnv.parse(process.env);

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  basePath: '/api/auth',
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  trustedOrigins: [env.BETTER_AUTH_URL, env.FRONTEND_URL],
  disabledPaths: ['/get-access-token', '/refresh-token', '/account-info'],
  telemetry: { enabled: false },
  logger: { disabled: true },
  advanced: {
    useSecureCookies: env.BETTER_AUTH_URL.startsWith('https:'),
    ipAddress: { ipAddressHeaders: ['x-forwarded-for'] },
  },
  emailAndPassword: { enabled: false },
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
      definePayload: ({ user }) => ({ sub: user.id }),
    },
    disableSettingJwtHeader: true,
  })],
});
