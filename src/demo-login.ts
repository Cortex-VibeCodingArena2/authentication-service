import { randomBytes } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { auth } from './auth.js';
import { db } from './db/index.js';
import { account, user } from './db/schema.js';
import { loadDemoAccounts } from './db/demo-accounts.js';

/**
 * Connexion démo : chaque compte de démo reçoit un compte « credential » avec un mot de passe
 * tiré au hasard à chaque démarrage et jamais exposé. Le front n'envoie que l'identifiant ;
 * Better Auth crée ensuite une session normale (cookie + JWT avec le rôle).
 */
export async function createDemoSignIn() {
  const password = randomBytes(24).toString('base64url');
  const hash = await (await auth.$context).password.hash(password);
  const ids = loadDemoAccounts().map((a) => a.id);
  const users = await db.select({ id: user.id, email: user.email }).from(user).where(inArray(user.id, ids));
  if (users.length === 0) console.warn('DEMO_LOGIN: aucun compte de démo en base, lancer `npm run db:seed`');
  for (const u of users) {
    await db.insert(account)
      .values({ id: `demo-${u.id}`, accountId: u.id, providerId: 'credential', userId: u.id, password: hash, updatedAt: new Date() })
      .onConflictDoUpdate({ target: account.id, set: { password: hash, updatedAt: new Date() } });
  }
  const emails = new Map(users.map((u) => [u.id, u.email]));

  return async (userId: string, headers: Headers): Promise<Response> => {
    const email = emails.get(userId);
    if (!email) return Response.json({ error: 'unknown_demo_user' }, { status: 404 });
    return auth.api.signInEmail({ body: { email, password }, headers, asResponse: true });
  };
}
