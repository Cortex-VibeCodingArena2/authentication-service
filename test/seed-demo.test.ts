import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('demo seeding upserts the same verified profile and closes the pool', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'auth-seed-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Node's test runner isolates this file in its own process.
  process.env.DEMO_DATA_DIR = dir;
  process.env.DATABASE_URL = 'postgresql://127.0.0.1/auth_test';
  await writeFile(join(dir, 'personas.json'), JSON.stringify([
    { id: 'alice', name: 'Alice Demo', email: 'alice@example.test', role: 'finance' },
    { id: 'bob', name: 'Bob Demo', email: 'bob@example.test', role: 'tech' },
  ]));

  const { pool } = await import('../src/db/index.js');
  const query = t.mock.method(pool, 'query', async (_query: { text: string }, _values: unknown[]) => ({ rows: [] }));
  const end = t.mock.method(pool, 'end', async () => {});
  t.mock.method(console, 'info', () => {});

  await import('../src/db/seed-demo.js');

  assert.equal(query.mock.callCount(), 2);
  for (const [index, profile] of [
    ['alice', 'Alice Demo', 'alice@example.test', true, 'finance'],
    ['bob', 'Bob Demo', 'bob@example.test', true, 'tech'],
  ].entries()) {
    const call = query.mock.calls[index];
    assert.ok(call);
    const [statement, values] = call.arguments;
    const sql = typeof statement === 'string' ? statement : statement.text;
    assert.match(sql, /^insert into "user" /);
    assert.match(sql, /on conflict \("id"\) do update set "name" = \$6, "email" = \$7, "email_verified" = \$8, "role" = \$9/);
    assert.deepEqual(values.slice(0, 9), [...profile, ...profile.slice(1)]);
  }
  assert.equal(end.mock.callCount(), 1);
});
