import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

/**
 * Comptes de démo = personas de l'entreprise fictive, lus dans le repo `demo-data` (source de vérité
 * partagée avec integration-service et le front). Ce repo est cloné à côté de celui-ci ; `DEMO_DATA_DIR`
 * permet de pointer ailleurs. Lu seulement par `npm run db:seed` et quand `DEMO_LOGIN=true`.
 */
const persona = z.object({
  id: z.string().regex(/^[a-z-]{1,32}$/),
  first_name: z.string().optional(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  service: z.string().optional(),
  job_title: z.string().optional(),
});
export type DemoAccount = z.infer<typeof persona>;

const company = z.object({
  name: z.string(),
  domain: z.string(),
  description: z.string().optional(),
});
export type DemoCompany = z.infer<typeof company>;

function demoFile(name: string): URL {
  const configured = process.env.DEMO_DATA_DIR?.trim();
  if (!configured) return new URL(`../../../demo-data/${name}`, import.meta.url);
  return pathToFileURL(resolve(isAbsolute(configured) ? configured : resolve(process.cwd(), configured), name));
}

let cached: DemoAccount[] | undefined;
export function loadDemoAccounts(): DemoAccount[] {
  if (cached) return cached;
  const file = demoFile('personas.json');
  if (!existsSync(file)) {
    throw new Error(
      `Comptes de démo introuvables (${file.pathname}) : clone le repo Cortex-VibeCodingArena2/demo-data à côté de authentication-service, ou définis DEMO_DATA_DIR.`,
    );
  }
  cached = z.array(persona).parse(JSON.parse(readFileSync(file, 'utf8')));
  return cached;
}

let cachedCompany: DemoCompany | null | undefined;
export function loadDemoCompany(): DemoCompany | undefined {
  if (cachedCompany !== undefined) return cachedCompany ?? undefined;
  const file = demoFile('company.json');
  if (!existsSync(file)) {
    cachedCompany = null;
    return undefined;
  }
  cachedCompany = company.parse(JSON.parse(readFileSync(file, 'utf8')));
  return cachedCompany;
}
