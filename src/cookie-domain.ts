import { isIP } from 'node:net';

const SECOND_LEVEL_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
  'com.br', 'net.br', 'org.br',
  'co.nz', 'org.nz', 'govt.nz',
  'co.za', 'org.za',
  'com.cn', 'net.cn', 'org.cn',
  'com.mx', 'com.tr', 'com.ar', 'com.sg', 'com.hk', 'co.in', 'co.kr',
  'github.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'herokuapp.com', 'fly.dev',
]);

function trimRepeatedEdges(value: string, character: '.' | '-'): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === character) start++;
  while (end > start && value[end - 1] === character) end--;
  return value.slice(start, end);
}

export function normalizeCookieDomain(value: string): string {
  return trimRepeatedEdges(value.trim(), '.').toLowerCase();
}

function isLocalOrIp(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return bare === 'localhost' || bare.endsWith('.localhost') || isIP(bare) !== 0;
}

/**
 * Resolves a shared parent cookie domain when the public API/OAuth origin and
 * frontend origin sit on distinct subdomains of the same site.
 */
export function resolveSharedCookieDomain(
  primaryOrigin: string,
  secondaryOrigin: string,
  explicitDomain?: string,
): string | undefined {
  if (explicitDomain) {
    return normalizeCookieDomain(explicitDomain) || undefined;
  }

  const primaryHost = new URL(primaryOrigin).hostname.toLowerCase();
  const secondaryHost = new URL(secondaryOrigin).hostname.toLowerCase();
  if (primaryHost === secondaryHost || isLocalOrIp(primaryHost) || isLocalOrIp(secondaryHost)) {
    return undefined;
  }

  const primaryLabels = primaryHost.split('.');
  const secondaryLabels = secondaryHost.split('.');
  const common: string[] = [];
  for (let i = 1; i <= Math.min(primaryLabels.length, secondaryLabels.length); i++) {
    const label = primaryLabels[primaryLabels.length - i];
    if (label === undefined || label !== secondaryLabels[secondaryLabels.length - i]) break;
    common.unshift(label);
  }

  if (common.length < 2) return undefined;
  const candidate = common.join('.');
  if (common.length === 2 && SECOND_LEVEL_PUBLIC_SUFFIXES.has(candidate)) {
    return undefined;
  }
  return candidate;
}

/**
 * Derives an environment-scoped Better Auth cookie prefix when cookies are shared
 * across a parent domain so sibling environments (e.g. dev and prod) do not collide.
 */
export function resolveCookiePrefix(betterAuthUrl: string, cookieDomain?: string): string | undefined {
  if (!cookieDomain) return undefined;
  const host = new URL(betterAuthUrl).hostname.toLowerCase();
  const suffix = `.${cookieDomain}`;
  const scope = host.endsWith(suffix) ? host.slice(0, -suffix.length) : host;
  const sanitized = trimRepeatedEdges(scope.replace(/[^a-z0-9-]+/g, '-'), '-');
  return sanitized ? `better-auth-${sanitized}` : 'better-auth';
}
