import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authEnv, databaseUrl } from '../src/env.js';

const validBase = {
  BETTER_AUTH_URL: 'https://auth.example.com',
  FRONTEND_URL: 'https://app.example.com',
  BETTER_AUTH_SECRET: 's'.repeat(32),
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
};

test('authEnv applies defaults and normalizes valid origins', () => {
  const parsed = authEnv.parse(validBase);
  assert.equal(parsed.HOST, '0.0.0.0');
  assert.equal(parsed.PORT, 3001);
  assert.equal(parsed.JWT_AUDIENCE, 'cortex-api');
  assert.equal(parsed.PORT_FILE, undefined);

  const loopback = authEnv.parse({
    ...validBase,
    HOST: '127.0.0.1',
    PORT: '0',
    PORT_FILE: '/tmp/auth.port',
    BETTER_AUTH_URL: 'http://localhost:8080/',
    FRONTEND_URL: 'http://127.0.0.1:5173',
    JWT_AUDIENCE: 'custom-aud',
  });
  assert.equal(loopback.HOST, '127.0.0.1');
  assert.equal(loopback.PORT, 0);
  assert.equal(loopback.PORT_FILE, '/tmp/auth.port');
  assert.equal(loopback.BETTER_AUTH_URL, 'http://localhost:8080');
  assert.equal(loopback.FRONTEND_URL, 'http://127.0.0.1:5173');
  assert.equal(loopback.JWT_AUDIENCE, 'custom-aud');

  const ipv6Loopback = authEnv.parse({
    ...validBase,
    BETTER_AUTH_URL: 'http://[::1]:3000',
  });
  assert.equal(ipv6Loopback.BETTER_AUTH_URL, 'http://[::1]:3000');

  const withDomain = authEnv.parse({ ...validBase, COOKIE_DOMAIN: ' ...Midmac.FR... ' });
  assert.equal(withDomain.COOKIE_DOMAIN, 'midmac.fr');
  const blankDomain = authEnv.parse({ ...validBase, COOKIE_DOMAIN: '   ' });
  assert.equal(blankDomain.COOKIE_DOMAIN, undefined);
});

test('authEnv validates each cookie domain label after normalization', () => {
  const parsed = authEnv.parse({ ...validBase, COOKIE_DOMAIN: ' .A.api-2.Example.TEST. ' });
  assert.equal(parsed.COOKIE_DOMAIN, 'a.api-2.example.test');

  for (const COOKIE_DOMAIN of ['localhost', 'bad domain.test', '...', 'example..test', '-api.test', 'api-.test', 'api_dev.test', 'api\n.test']) {
    assert.throws(() => authEnv.parse({ ...validBase, COOKIE_DOMAIN }), /COOKIE_DOMAIN must be a valid domain name/);
  }
});

test('authEnv rejects insecure origins, URLs with path/userinfo, and weak secrets', () => {
  assert.throws(() => authEnv.parse({ ...validBase, BETTER_AUTH_URL: 'http://auth.example.com' }));
  assert.throws(() => authEnv.parse({ ...validBase, FRONTEND_URL: 'https://app.example.com/sub' }));
  assert.throws(() => authEnv.parse({ ...validBase, BETTER_AUTH_URL: 'https://user:pass@auth.example.com' }));
  assert.throws(() => authEnv.parse({ ...validBase, BETTER_AUTH_URL: 'https://auth.example.com?x=1' }));
  assert.throws(() => authEnv.parse({ ...validBase, BETTER_AUTH_SECRET: 'short' }));
  assert.throws(() => authEnv.parse({ ...validBase, GOOGLE_CLIENT_ID: '   ' }));
  assert.throws(() => authEnv.parse({ ...validBase, GOOGLE_CLIENT_SECRET: '' }));
  assert.throws(() => authEnv.parse({ ...validBase, HOST: '192.168.1.1' }));
  assert.throws(() => authEnv.parse({ ...validBase, PORT: '70000' }));
});

test('databaseUrl accepts postgres/postgresql protocols and rejects others', () => {
  assert.equal(
    databaseUrl.parse('postgresql://user:pass@db:5432/auth'),
    'postgresql://user:pass@db:5432/auth',
  );
  assert.equal(
    databaseUrl.parse('postgres://user:pass@db:5432/auth'),
    'postgres://user:pass@db:5432/auth',
  );
  assert.throws(() => databaseUrl.parse('mysql://user:pass@db:3306/auth'));
  assert.throws(() => databaseUrl.parse('https://db.example.com'));
  assert.throws(() => databaseUrl.parse('not-a-url'));
});
