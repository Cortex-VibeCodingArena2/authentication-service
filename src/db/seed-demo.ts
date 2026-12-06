import { loadDemoAccounts } from './demo-accounts.js';
import { db, pool } from './index.js';
import { user } from './schema.js';

try {
  const accounts = loadDemoAccounts();
  for (const { id, name, email, role } of accounts) {
    const profile = { name, email, role, emailVerified: true };
    await db.insert(user).values({ id, ...profile }).onConflictDoUpdate({ target: user.id, set: profile });
  }
  console.info(`Seeded ${accounts.length} demo accounts`);
} finally {
  await pool.end();
}
