import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';

async function fixture(t: TestContext, useRelativePath = false) {
  const dir = await mkdtemp(join(tmpdir(), 'auth-demo-'));
  const previous = process.env.DEMO_DATA_DIR;
  process.env.DEMO_DATA_DIR = useRelativePath ? relative(process.cwd(), dir) : dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.DEMO_DATA_DIR;
    else process.env.DEMO_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const moduleUrl = new URL('../src/db/demo-accounts.ts', import.meta.url);
  moduleUrl.searchParams.set('fixture', t.name);
  const loaders = await import(moduleUrl.href) as typeof import('../src/db/demo-accounts.js');
  return { dir, ...loaders };
}

test('loads and caches personas and company from the configured directory', async (t) => {
  const { dir, loadDemoAccounts, loadDemoCompany } = await fixture(t, true);
  const account = { id: 'alice', name: 'Alice Demo', email: 'alice@example.test', role: 'finance' };
  const company = { name: 'Demo', domain: 'example.test' };
  await writeFile(join(dir, 'personas.json'), JSON.stringify([account]));
  await writeFile(join(dir, 'company.json'), JSON.stringify(company));
  assert.deepEqual(loadDemoAccounts(), [account]);
  assert.deepEqual(loadDemoCompany(), company);
  await writeFile(join(dir, 'personas.json'), '[]');
  await writeFile(join(dir, 'company.json'), '{}');
  assert.deepEqual(loadDemoAccounts(), [account]);
  assert.deepEqual(loadDemoCompany(), company);
});

test('requires valid personas but allows an absent company file', async (t) => {
  const { dir, loadDemoAccounts, loadDemoCompany } = await fixture(t);
  assert.throws(loadDemoAccounts, /Comptes de démo introuvables/);
  await writeFile(join(dir, 'personas.json'), '[{"id":"Alice"}]');
  assert.throws(loadDemoAccounts, { name: 'ZodError' });
  assert.equal(loadDemoCompany(), undefined);
  await writeFile(join(dir, 'company.json'), '{"name":"Demo","domain":"example.test"}');
  assert.equal(loadDemoCompany(), undefined);
});
