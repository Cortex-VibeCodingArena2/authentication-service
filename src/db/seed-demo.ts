import { db, pool } from './index.js';
import { user } from './schema.js';

export const DEMO_ACCOUNTS = [
  { id: 'alexandre', name: 'Alexandre', email: 'alexandre@cortex-demo.fr', role: 'direction' },
  { id: 'claire', name: 'Claire', email: 'claire@cortex-demo.fr', role: 'finance' },
  { id: 'thomas', name: 'Thomas', email: 'thomas@cortex-demo.fr', role: 'tech' },
  { id: 'camille', name: 'Camille', email: 'camille@cortex-demo.fr', role: 'dpo' },
  { id: 'marc', name: 'Marc Lefèvre', email: 'marc.lefevre@cortex-demo.fr', role: 'tech' },
] as const;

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
