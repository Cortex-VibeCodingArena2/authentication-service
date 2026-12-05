import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseUrl } from '../env.js';

export const pool = new pg.Pool({
  connectionString: databaseUrl.parse(process.env.DATABASE_URL),
  max: 10,
  connectionTimeoutMillis: 3_000,
  query_timeout: 5_000,
  statement_timeout: 5_000,
});
pool.on('error', () => console.error('Idle PostgreSQL connection failed'));

export const db = drizzle(pool);
