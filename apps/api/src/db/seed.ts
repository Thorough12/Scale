// Demo data: one agency in the Philadelphia area with staff, aides, clients, two weeks of shifts and messages.
// Usage: npm run db:seed   (DESTROYS the database contents; refuses to run in production)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { config } from '../config.js';
import { db, pool, schema } from './index.js';
import { encrypt } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { redis } from '../lib/redis.js';

if (config.IS_PROD) { console.error('Refusing to seed a production database.'); process.exit(1); }

export const DEMO_PASSWORD = 'CareTeam!2026';

export async function resetDatabase() {
  await db.execute(sql`drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;`);
  const here = path.dirname(fileURLToPath(import.meta.url));
  await migrate(db, { migrationsFolder: path.resolve(here, '../../drizzle') });
}

export async function seed() {
  await resetDatabase();
  const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const [agency] = await db.insert(schema.agencies).values({ name: 'Brightwater Home Care', phone: '(215) 555-0140' }).returning();
  const A = agency!.id;
  const user = async (role: 'admin' | 'aide' | 'client', email: string, first: string, last: string, lang: string, city: string, zip: string, lat: number, lng: number, phi: Record<string, string>) =>
    (await db.insert(schema.users).values({ agencyId: A, role, email, passwordHash: hash, firstName: first, lastName: last, preferredLanguage: lang, city, zip, lat, lng, phiEnc: encrypt(phi) }).returning())[0]!.id;

  const admin = await user('admin', 'admin@brightwater.care', 'Dana', 'Whitfield', 'en', 'Philadelphia', '19103', 39.952, -75.172, { title: 'Care coordinator', phone: '(215) 555-0141', gender: 'Female' });
  await user('admin', 'ops@brightwater.care', 'Marcus', 'Bell', 'en', 'Philadelphia', '19103', 39.952, -75.172, { title: 'Scheduling manager', phone: '(215) 555-0142', gender: 'Male' });

  const aideData: [string, string, string, string, string, string, number, number, string, string, string][] = [
    ['maria.lopez@brightwater.care', 'Maria', 'Lopez', 'es', 'Philadelphia', '19125', 39.976, -75.126, 'HHA, CPR', 'Car', 'English, Spanish'],
    ['james.okafor@brightwater.care', 'James', 'Okafor', 'en', 'Philadelphia', '19143', 39.944, -75.227, 'CNA, CPR, First aid', 'Transit', 'English, Igbo'],
    ['lin.chen@brightwater.care', 'Lin', 'Chen', 'zh', 'Philadelphia', '19107', 39.953, -75.157, 'HHA', 'Transit', 'Mandarin, Cantonese, English'],
    ['rose.pierre@brightwater.care', 'Rose', 'Pierre', 'ht', 'Upper Darby', '19082', 39.958, -75.269, 'CNA, Dementia care', 'Car', 'Haitian Creole, French, English'],
    ['olga.ivanova@brightwater.care', 'Olga', 'Ivanova', 'ru', 'Philadelphia', '19116', 40.117, -75.016, 'HHA, Hoyer lift', 'Car', 'Russian, English'],
    ['tasha.green@brightwater.care', 'Tasha', 'Green', 'en', 'Philadelphia', '19144', 40.034, -75.175, 'CNA, CPR', 'Car', 'English'],
    ['minh.nguyen@brightwater.care', 'Minh', 'Nguyen', 'vi', 'Philadelphia', '19148', 39.920, -75.159, 'HHA, Medication reminders', 'Car', 'Vietnamese, English'],
    ['grace.kim@brightwater.care', 'Grace', 'Kim', 'ko', 'Cheltenham', '19012', 40.060, -75.102, 'HHA', 'Car', 'Korean, English'],
    ['devon.harris@brightwater.care', 'Devon', 'Harris', 'en', 'Trenton', '08608', 40.220, -74.764, 'CNA', 'Car', 'English'], // outside the 10-mile radius
  ];
  const streets = ['Girard Ave', 'Baltimore Ave', 'Race St', 'Garrett Rd', 'Bustleton Ave', 'Germantown Ave', 'Snyder Ave', 'Church Rd', 'Hamilton Ave'];
  const aides: number[] = [];
  for (const [i, [email, f, l, lang, city, zip, lat, lng, certs, transport, langs]] of aideData.entries()) {
    aides.push(await user('aide', email, f, l, lang, city, zip, lat, lng, {
      dob: `19${78 + i}-0${(i % 9) + 1}-1${i}`, gender: ['Female', 'Male', 'Female', 'Female', 'Female', 'Female', 'Male', 'Female', 'Male'][i]!,
      phone: `(215) 555-01${50 + i}`, street: `${120 + i * 37} ${streets[i]}`, state: i === 8 ? 'NJ' : 'PA', certifications: certs, cert_expiry: '2027-06-30',
      hire_date: `202${i % 5}-03-01`, transportation: transport, languages_spoken: langs, ethnicity: i === 0 ? 'Hispanic or Latino' : 'Not Hispanic or Latino',
      emergency_name: 'On file', emergency_relationship: 'Spouse', emergency_phone: `(215) 555-02${10 + i}`, availability: 'Weekdays, some weekends',
    }));
  }

  const clientData: [string, string, string, string, string, string, number, number, string, string, string][] = [
    ['walter.green@example.com', 'Walter', 'Green', 'en', 'Philadelphia', '19146', 39.938, -75.180, 'Type 2 diabetes, hypertension', 'Walker', 'Bathing, meal prep, medication reminders'],
    ['ana.rodriguez@example.com', 'Ana', 'Rodríguez', 'es', 'Philadelphia', '19133', 39.993, -75.141, 'COPD', 'Independent with cane', 'Light housekeeping, companionship, errands'],
    ['harold.fitz@example.com', 'Harold', 'Fitzgerald', 'en', 'Philadelphia', '19119', 40.053, -75.191, "Parkinson's disease", 'Wheelchair', 'Transfers, bathing, dressing'],
    ['mei.wong@example.com', 'Mei', 'Wong', 'zh', 'Philadelphia', '19107', 39.955, -75.155, 'Osteoarthritis', 'Walker', 'Personal care, meal prep'],
    ['bernard.lewis@example.com', 'Bernard', 'Lewis', 'en', 'Philadelphia', '19131', 39.985, -75.225, 'CHF, early dementia', 'Walker', 'Supervision, medication reminders, meals'],
    ['svetlana.petrova@example.com', 'Svetlana', 'Petrova', 'ru', 'Philadelphia', '19115', 40.090, -75.041, 'Post hip replacement', 'Walker', 'Bathing, PT exercises, housekeeping'],
    ['dorothy.johnson@example.com', 'Dorothy', 'Johnson', 'en', 'Philadelphia', '19121', 39.982, -75.178, "Alzheimer's (moderate)", 'Independent, wanders', 'Supervision, redirection, personal care'],
    ['thanh.tran@example.com', 'Thanh', 'Tran', 'vi', 'Philadelphia', '19148', 39.918, -75.162, 'Stroke recovery, left side weakness', 'Wheelchair', 'Transfers, feeding assistance, bathing'],
    ['eleanor.price@example.com', 'Eleanor', 'Price', 'en', 'Wynnewood', '19096', 39.996, -75.276, 'Macular degeneration', 'Independent', 'Errands, reading mail, companionship'],
  ];
  const cStreets = ['Christian St', 'N 5th St', 'Wissahickon Ave', 'Arch St', 'Lancaster Ave', 'Red Lion Rd', 'W Diamond St', 'Jackson St', 'Lancaster Ave'];
  const ec = ['Karen Green', 'Luis Rodríguez', 'Patricia Fitzgerald', 'David Wong', 'Angela Lewis', 'Igor Petrov', 'Michael Johnson', 'Linh Tran', 'Susan Price'];
  const clients: number[] = [];
  for (const [i, [email, f, l, lang, city, zip, lat, lng, dx, mobility, needs]] of clientData.entries()) {
    clients.push(await user('client', email, f, l, lang, city, zip, lat, lng, {
      dob: `19${38 + i * 3}-1${i % 2}-0${(i % 8) + 1}`, gender: ['Male', 'Female', 'Male', 'Female', 'Male', 'Female', 'Female', 'Male', 'Female'][i]!,
      phone: `(215) 555-03${10 + i}`, street: `${400 + i * 53} ${cStreets[i]}`, state: 'PA', medicaid_id: `M${String(482910 + i * 7731).padStart(9, '0')}`,
      insurance: ['Medicaid waiver', 'Medicare + Medicaid', 'Private pay', 'Long-term care insurance'][i % 4]!, physician: ['Dr. Patel', 'Dr. Romero', 'Dr. Okonkwo', 'Dr. Liu'][i % 4]!,
      diagnoses: dx, allergies: ['Penicillin', 'None known', 'Latex', 'Sulfa drugs'][i % 4]!, mobility, care_needs: needs,
      languages_spoken: ({ en: 'English', es: 'Spanish', zh: 'Cantonese', ru: 'Russian', vi: 'Vietnamese' } as Record<string, string>)[lang]!,
      emergency_name: ec[i]!, emergency_relationship: ['Daughter', 'Son', 'Wife', 'Son', 'Daughter', 'Son', 'Son', 'Daughter', 'Niece'][i]!, emergency_phone: `(267) 555-04${10 + i}`,
      race: ['Black or African American', 'White', 'White', 'Asian', 'Black or African American', 'White', 'Black or African American', 'Asian', 'White'][i]!,
      ethnicity: i === 1 ? 'Hispanic or Latino' : 'Not Hispanic or Latino', marital_status: ['Widowed', 'Widowed', 'Married', 'Widowed', 'Divorced', 'Widowed', 'Widowed', 'Married', 'Single'][i]!,
    }));
  }

  // Shifts for this week and next, in the agency's time zone.
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: config.TIMEZONE }));
  const offset = local.getTime() - now.getTime();
  const monday = new Date(local); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const at = (day: number, hour: number) => { const d = new Date(monday); d.setDate(d.getDate() + day); d.setHours(Math.floor(hour), (hour % 1) * 60, 0, 0); return new Date(d.getTime() - offset); };
  const plan: [number, number, number[], number, number, string][] = [
    [0, 1, [0, 1, 2, 3, 4], 8, 4, 'Personal care'], [1, 0, [0, 2, 4], 10, 3, 'Companionship'], [2, 5, [0, 1, 2, 3, 4, 5], 7, 6, 'Personal care'],
    [3, 2, [1, 3, 5], 9, 4, 'Personal care'], [4, 3, [0, 1, 2, 3, 4], 13, 5, 'Medication reminders'], [5, 4, [0, 2, 4], 9, 4, 'Personal care'],
    [6, 3, [5, 6], 9, 8, 'Respite'], [6, 5, [0, 1, 2, 3, 4], 14.5, 6, 'Companionship'], [7, 6, [0, 1, 2, 3, 4, 5, 6], 8, 5, 'Personal care'],
    [8, 7, [1, 4], 11, 3, 'Transportation'], [0, 0, [5], 9, 4, 'Personal care'],
  ];
  const notes = ['Use side door; key in lockbox (code with office).', 'Prefers conversation in Spanish. Likes walks if weather allows.', 'Use gait belt for transfers.', '',
    'Check pill organizer — evening dose.', 'PT exercises sheet on fridge.', 'Do not leave alone. Door alarm on.', 'Soft diet. Thickened liquids.', 'Read mail aloud; help with bills.'];
  const rows: (typeof schema.shifts.$inferInsert)[] = [];
  for (const week of [0, 1]) for (const [ci, ai, days, h, len, care] of plan) for (const d of days) {
    const start = at(week * 7 + d, h), end = new Date(start.getTime() + len * 3600e3);
    const past = end < now;
    const open = !past && ((week === 1 && ci === 4 && d === 2) || (week === 0 && ci === 2 && d === 5) || (week === 1 && ci === 8 && d === 4));
    rows.push({ agencyId: A, clientId: clients[ci]!, aideId: open ? null : aides[ai]!, startAt: start, endAt: end, status: open ? 'open' : past ? 'completed' : 'scheduled',
      careType: care, notesEnc: notes[ci] ? encrypt(notes[ci]) : null, createdBy: admin });
  }
  rows.push({ agencyId: A, clientId: clients[1]!, startAt: at(9, 13), endAt: at(9, 16), status: 'requested', careType: 'Transportation',
    notesEnc: encrypt('Cardiology appointment at Temple — need escort and wait.'), createdBy: clients[1]! });
  await db.insert(schema.shifts).values(rows);

  const msg = async (from: number, to: number, subject: string, body: string, lang = 'en', parentId: number | null = null) =>
    (await db.insert(schema.messages).values({ agencyId: A, senderId: from, recipientId: to, parentId, subjectEnc: encrypt(subject)!, bodyEnc: encrypt(body)!, lang }).returning())[0]!.id;
  const m1 = await msg(clients[1]!, admin, 'Cita con el cardiólogo', 'Hola, necesito ayuda para ir a mi cita con el cardiólogo la próxima semana. ¿Puede venir María conmigo? Gracias.', 'es');
  await msg(admin, clients[1]!, 'Re: Cita con el cardiólogo', 'Hi Ana — we received your request and will confirm a caregiver by Friday.', 'en', m1);
  await msg(aides[0]!, admin, 'Mileage for November', 'Hi Dana, I submitted my mileage log for November. Let me know if you need receipts.');
  await msg(admin, aides[2]!, 'Welcome to the team', 'Lin, welcome aboard! Your orientation checklist is complete. Reach out any time.');
  await msg(aides[1]!, clients[0]!, 'Tomorrow', 'Good evening Mr. Green, I will bring the shower chair tomorrow morning. See you at 8.');
  await db.insert(schema.notifications).values({ userId: admin, kind: 'request', title: 'Ana Rodríguez requested a visit', body: 'Transportation · next week', link: '/today' });
  await audit(null, 'system.seed', { agencyId: A });
  return { agencyId: A, admin, aides, clients };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seed();
  await redis.flushdb(); // clear queued jobs and rate limits from earlier runs
  await pool.end(); await redis.quit();
  console.log(`Seeded. Password for every demo account: ${DEMO_PASSWORD}
  Admin:  admin@brightwater.care
  Aides:  maria.lopez@brightwater.care, lin.chen@brightwater.care, …
  Client: walter.green@example.com, ana.rodriguez@example.com, …`);
}
