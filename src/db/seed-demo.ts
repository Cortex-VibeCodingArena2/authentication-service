import { db, pool } from './index.js';
import { loadDemoAccounts } from './demo-accounts.js';
import { user } from './schema.js';

try {
  const accounts = loadDemoAccounts();
  for (const account of accounts) {
    await db.insert(user).values({ id: account.id, name: account.name, email: account.email, role: account.role, emailVerified: true }).onConflictDoUpdate({
      target: user.id,
      set: { name: account.name, email: account.email, role: account.role, emailVerified: true },
    });
  }
  console.info(`Seeded ${accounts.length} demo accounts`);
} finally {
  await pool.end();
}
