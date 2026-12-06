import { z } from 'zod';
import { normalizeCookieDomain } from './cookie-domain.js';

const origin = z.url().transform((value) => new URL(value)).refine((url) =>
  !url.username && !url.password && url.href === `${url.origin}/` &&
  (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
  'Use an HTTPS origin or a loopback HTTP origin',
).transform((url) => url.origin);

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

function isCookieDomain(value: string): boolean {
  const labels = value.split('.');
  return labels.length >= 2 && labels.every((label) =>
    /^[a-z0-9-]+$/.test(label) && !label.startsWith('-') && !label.endsWith('-'),
  );
}

const cookieDomain = z.preprocess(
  emptyToUndefined,
  z.string().transform(normalizeCookieDomain)
    .refine(isCookieDomain, 'COOKIE_DOMAIN must be a valid domain name')
    .optional(),
);

export const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const authEnv = z.object({
  HOST: z.enum(['0.0.0.0', '127.0.0.1']).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  PORT_FILE: z.string().min(1).optional(),
  BETTER_AUTH_URL: origin,
  FRONTEND_URL: origin,
  COOKIE_DOMAIN: cookieDomain,
  BETTER_AUTH_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  JWT_AUDIENCE: z.string().min(1).default('cortex-api'),
  // Connexion sans Google aux comptes de démo (seed-demo). Jamais activée par défaut.
  DEMO_LOGIN: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});
