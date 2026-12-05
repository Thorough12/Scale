// First-run setup: when the database has no users, create the agency and its first admin from
// BOOTSTRAP_* settings. The admin must choose a new password at first sign-in.
import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { passwordProblems } from '@swift/shared';
import { config } from '../config.js';
import { db, schema } from './index.js';
import { audit } from '../lib/audit.js';

export async function bootstrap() {
  const { BOOTSTRAP_AGENCY_NAME: name, BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: password } = config;
  if (!name || !email || !password) return 'skipped (BOOTSTRAP_* not set)';
  const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int n from users`)).rows as { n: number }[];
  if (n > 0) {
    // Keep a single-agency deployment's name in step with its deploy setting.
    const agencies = await db.select({ id: schema.agencies.id, name: schema.agencies.name }).from(schema.agencies);
    if (agencies.length === 1 && agencies[0]!.name !== name) {
      await db.update(schema.agencies).set({ name }).where(eq(schema.agencies.id, agencies[0]!.id));
      return `renamed agency to "${name}"`;
    }
    return 'skipped (accounts already exist)';
  }
  const problems = passwordProblems(password);
  if (problems.length) throw new Error(`BOOTSTRAP_ADMIN_PASSWORD needs ${problems.join(', ')}`);
  const [agency] = await db.insert(schema.agencies).values({ name }).returning();
  const [admin] = await db.insert(schema.users).values({
    agencyId: agency!.id, role: 'admin', email: email.toLowerCase(), passwordHash: await bcrypt.hash(password, config.BCRYPT_ROUNDS),
    firstName: 'Agency', lastName: 'Administrator', mustChangePassword: true,
  }).returning();
  await audit(null, 'system.bootstrap', { agencyId: agency!.id, resource: 'user', resourceId: admin!.id });
  return `created agency "${name}" and admin ${email}`;
}
