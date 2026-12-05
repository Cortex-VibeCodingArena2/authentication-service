import { db, pool } from './index.js';
import { DEMO_ACCOUNTS } from './demo-accounts.js';
import { user } from './schema.js';


try {
  for (const account of DEMO_ACCOUNTS) {
    await db.insert(user).values({ ...account, emailVerified: true }).onConflictDoUpdate({
      target: user.id,
      set: { name: account.name, email: account.email, role: account.role, emailVerified: true },
    });
  }
  console.info(`Seeded ${DEMO_ACCOUNTS.length} demo accounts`);
} finally {
  await pool.end();
}
