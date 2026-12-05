import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { buildAuthOptions } from './auth-config.js';
import { db } from './db/index.js';
import * as schema from './db/schema.js';
import { authEnv } from './env.js';

export const env = authEnv.parse(process.env);

export const auth = betterAuth(
  buildAuthOptions(env, drizzleAdapter(db, { provider: 'pg', schema })),
);
