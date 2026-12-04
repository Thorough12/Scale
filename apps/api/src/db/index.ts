// Postgres connection pool + Drizzle instance.
import fs from 'node:fs';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import * as schema from './schema.js';

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 20,
  // Require TLS to managed databases in production (sslmode in DATABASE_URL also works).
  ssl: config.DB_CA_FILE
    ? { rejectUnauthorized: true, ca: fs.readFileSync(config.DB_CA_FILE, 'utf8') }
    : config.IS_PROD && !/sslmode=disable/.test(config.DATABASE_URL) ? { rejectUnauthorized: true } : undefined,
});
export const db = drizzle(pool, { schema });
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export { schema };
