// Applies SQL migrations from ./drizzle. Run before starting the API (the Docker image does this automatically).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './index.js';
import { bootstrap } from './bootstrap.js';

const here = path.dirname(fileURLToPath(import.meta.url));
await migrate(db, { migrationsFolder: path.resolve(here, '../../drizzle') });
console.log('Migrations applied.');
console.log(`First-run setup: ${await bootstrap()}`);
await pool.end();
