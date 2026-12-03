// Accounts and demographics for clients, aides and agency staff.
import { Router, type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { PHI_FIELDS, SELF_EDITABLE_FIELDS, LANGUAGE_CODES, createUserSchema, updateUserSchema, type Role } from '@hearth/shared';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { decryptJSON, encrypt, randomToken } from '../lib/crypto.js';
import { geocode, roundCoord } from '../lib/geo.js';
import { httpError } from '../lib/errors.js';
import { parse, idParam } from '../middleware/validate.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { broadcastOpenShift } from '../services/dispatch.js';
import type { SessionUser } from '../types/express.js';

const { users, shifts, sessions, shiftEvents } = schema;
type UserRow = typeof users.$inferSelect;
export const router = Router();
router.use(requireAuth);
fs.mkdirSync(config.UPLOAD_DIR, { recursive: true, mode: 0o700 });

function pickPhi(role: Role, src: Record<string, string> = {}) {
  const allowed = [...PHI_FIELDS.common, ...PHI_FIELDS[role]] as string[];
  return Object.fromEntries(Object.entries(src).filter(([k]) => allowed.includes(k)).map(([k, v]) => [k, String(v ?? '').slice(0, 2000)]));
}

type Level = 'none' | 'basic' | 'caregiver' | 'care' | 'full';
/** How much of `target` the viewer may see — HIPAA minimum necessary. */
export async function accessLevel(viewer: SessionUser, target: UserRow | undefined): Promise<Level> {
  if (!target || target.agencyId !== viewer.agencyId) return 'none';
  if (viewer.id === target.id || viewer.role === 'admin') return 'full';
  if (target.role === 'admin') return 'basic';
  const recent = new Date(Date.now() - 30 * 864e5);
  const linked = async (aideId: number, clientId: number) => (await db.select({ id: shifts.id }).from(shifts).where(and(
    eq(shifts.aideId, aideId), eq(shifts.clientId, clientId), inArray(shifts.status, ['scheduled', 'completed']), gt(shifts.endAt, recent))).limit(1)).length > 0;
  if (viewer.role === 'aide' && target.role === 'client' && await linked(viewer.id, target.id)) return 'care';
  if (viewer.role === 'client' && target.role === 'aide' && await linked(target.id, viewer.id)) return 'caregiver';
  return target.status === 'active' ? 'basic' : 'none';
}

const CARE_VIEW = ['phone', 'street', 'unit', 'state', 'languages_spoken', 'emergency_name', 'emergency_relationship', 'emergency_phone', 'allergies', 'mobility', 'care_needs', 'diagnoses'];
function present(u: UserRow, level: Level) {
  const base = { id: u.id, role: u.role, first_name: u.firstName, last_name: u.lastName, has_photo: !!u.photoFile, preferred_language: u.preferredLanguage, status: u.status };
  if (level === 'basic') return base;
  const phi = decryptJSON<Record<string, string>>(u.phiEnc);
  if (level === 'caregiver') return { ...base, phi: { languages_spoken: phi.languages_spoken, certifications: phi.certifications, gender: phi.gender } };
  if (level === 'care') return { ...base, city: u.city, zip: u.zip, phi: Object.fromEntries(CARE_VIEW.map((k) => [k, phi[k]])) };
  return {
    ...base, email: u.email, city: u.city, zip: u.zip, lat: u.lat, lng: u.lng, phi, mfa_enabled: u.mfaEnabled,
    last_login_at: u.lastLoginAt, created_at: u.createdAt, locked: !!(u.lockedUntil && u.lockedUntil > new Date()),
  };
}

// ---------- list ----------
router.get('/', async (req, res) => {
  const me = req.user!;
  const role = (['aide', 'client', 'admin'] as const).find((r) => r === req.query.role);
  const q = String(req.query.q ?? '').trim().toLowerCase();
  let rows: UserRow[];
  if (me.role === 'admin') {
    rows = await db.select().from(users).where(and(eq(users.agencyId, me.agencyId), ne(users.status, 'deleted'), role ? eq(users.role, role) : undefined))
      .orderBy(asc(users.lastName), asc(users.firstName));
  } else {
    // Aides and clients see agency staff plus the people they share shifts with.
    const mine = me.role === 'aide' ? shifts.aideId : shifts.clientId, theirs = me.role === 'aide' ? shifts.clientId : shifts.aideId;
    const linked = db.selectDistinct({ id: theirs }).from(shifts).where(and(eq(mine, me.id), inArray(shifts.status, ['scheduled', 'completed'])));
    rows = await db.select().from(users).where(and(eq(users.agencyId, me.agencyId), eq(users.status, 'active'),
      sql`(${users.role} = 'admin' or ${users.id} in (${linked}))`, role ? eq(users.role, role) : undefined)).orderBy(asc(users.role), asc(users.lastName));
  }
  if (q) rows = rows.filter((r) => `${r.firstName} ${r.lastName} ${r.email} ${r.city ?? ''} ${r.zip ?? ''}`.toLowerCase().includes(q));
  if (me.role !== 'admin') return res.json(rows.map((u) => present(u, 'basic')));
  const now = new Date();
  const counts = await db.execute<{ id: number; n: number }>(sql`
    select id, count(*)::int n from (
      select aide_id id from shifts where status = 'scheduled' and start_at > ${now} and aide_id is not null and agency_id = ${me.agencyId}
      union all select client_id from shifts where status in ('scheduled','open') and start_at > ${now} and agency_id = ${me.agencyId}
    ) x group by id`);
  const upcoming = new Map(counts.rows.map((r) => [Number(r.id), r.n]));
  res.json(rows.map((u) => ({
    ...present(u, 'basic'), email: u.email, city: u.city, zip: u.zip, last_login_at: u.lastLoginAt,
    locked: !!(u.lockedUntil && u.lockedUntil > now), upcoming: upcoming.get(u.id) ?? 0, phone: decryptJSON<Record<string, string>>(u.phiEnc).phone ?? '',
  })));
  await audit(req, 'phi.list', { resource: 'user', detail: { role, count: rows.length } });
});

router.get('/meta', (_req, res) => res.json({ phiFields: PHI_FIELDS, selfEditable: SELF_EDITABLE_FIELDS, languages: LANGUAGE_CODES }));

// ---------- detail ----------
router.get('/:id', async (req, res) => {
  const [u] = await db.select().from(users).where(eq(users.id, idParam(req.params.id)));
  const lvl = await accessLevel(req.user!, u);
  if (lvl === 'none' || (u!.status === 'deleted' && req.user!.role !== 'admin')) throw httpError(404, 'Person not found.');
  await audit(req, 'phi.view', { resource: 'user', resourceId: u!.id, detail: { level: lvl } });
  res.json(present(u!, lvl));
});

// ---------- create ----------
function tempPassword() {
  const words = ['Maple', 'River', 'Cedar', 'Harbor', 'Willow', 'Summit', 'Meadow', 'Juniper'];
  return `${words[Math.floor(Math.random() * words.length)]}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}-${Math.floor(10 + Math.random() * 89)}!`;
}
async function resolveLocation(b: { lat?: unknown; lng?: unknown; city?: string; zip?: string }, phi: Record<string, string>) {
  if (b.lat !== undefined && b.lat !== '' && b.lng !== undefined && b.lng !== '') return { lat: roundCoord(b.lat), lng: roundCoord(b.lng) };
  return (await geocode({ street: phi.street, city: b.city, state: phi.state, zip: b.zip })) ?? { lat: null, lng: null };
}

router.post('/', requireRole('admin'), async (req, res) => {
  const b = parse(createUserSchema, req.body);
  if ((await db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, b.email))).length) throw httpError(409, 'An account with this email already exists.');
  const phi = pickPhi(b.role, b.phi);
  const loc = await resolveLocation(b, phi);
  const temp = tempPassword();
  const [u] = await db.insert(users).values({
    agencyId: req.user!.agencyId, role: b.role, email: b.email, passwordHash: await bcrypt.hash(temp, config.BCRYPT_ROUNDS),
    firstName: b.first_name, lastName: b.last_name, preferredLanguage: b.preferred_language, city: b.city, zip: b.zip,
    lat: loc.lat, lng: loc.lng, phiEnc: encrypt(phi), mustChangePassword: true,
  }).returning({ id: users.id });
  await audit(req, 'user.create', { resource: 'user', resourceId: u!.id, detail: { role: b.role } });
  res.status(201).json({ id: u!.id, tempPassword: temp, located: loc.lat != null });
});

// ---------- update ----------
router.put('/:id', async (req, res) => {
  const [u] = await db.select().from(users).where(eq(users.id, idParam(req.params.id)));
  const me = req.user!;
  const isAdmin = me.role === 'admin' && u?.agencyId === me.agencyId, isSelf = u?.id === me.id;
  if (!u || (!isAdmin && !isSelf) || u.status === 'deleted') throw httpError(404, 'Person not found.');
  const b = parse(updateUserSchema, req.body);
  const phi = decryptJSON<Record<string, string>>(u.phiEnc);
  const incoming = pickPhi(u.role, b.phi);
  for (const [k, v] of Object.entries(incoming)) if (isAdmin || (SELF_EDITABLE_FIELDS as readonly string[]).includes(k)) phi[k] = v;
  const set: Partial<typeof users.$inferInsert> = { preferredLanguage: b.preferred_language ?? u.preferredLanguage, updatedAt: new Date() };
  if (isAdmin) {
    Object.assign(set, { firstName: b.first_name ?? u.firstName, lastName: b.last_name ?? u.lastName, city: b.city ?? u.city, zip: b.zip ?? u.zip });
    if (b.email && b.email !== u.email.toLowerCase()) {
      if ((await db.select({ id: users.id }).from(users).where(and(eq(sql`lower(${users.email})`, b.email), ne(users.id, u.id)))).length) throw httpError(409, 'Another account already uses this email.');
      set.email = b.email;
    }
    const oldPhi = decryptJSON<Record<string, string>>(u.phiEnc);
    const moved = set.city !== u.city || set.zip !== u.zip || (incoming.street !== undefined && incoming.street !== oldPhi.street);
    if ((b.lat !== undefined && b.lat !== '') || moved) {
      const loc = await resolveLocation({ ...b, city: set.city ?? undefined, zip: set.zip ?? undefined }, phi);
      if (loc.lat != null) Object.assign(set, loc);
    }
  }
  set.phiEnc = encrypt(phi);
  const [updated] = await db.update(users).set(set).where(eq(users.id, u.id)).returning();
  await audit(req, 'phi.update', { resource: 'user', resourceId: u.id, detail: { fields: [...Object.keys(set).filter((k) => !['phiEnc', 'updatedAt'].includes(k)), ...Object.keys(incoming)] } });
  res.json(present(updated!, 'full'));
});

// ---------- admin account actions ----------
async function agencyUser(req: Request) {
  const [u] = await db.select().from(users).where(and(eq(users.id, idParam(req.params.id)), eq(users.agencyId, req.user!.agencyId)));
  if (!u || u.status === 'deleted') throw httpError(404, 'Person not found.');
  return u;
}

router.post('/:id/status', requireRole('admin'), async (req, res) => {
  const u = await agencyUser(req);
  if (u.id === req.user!.id) throw httpError(400, 'You cannot change your own account status.');
  const action = String(req.body?.action);
  if (action === 'disable') { await db.update(users).set({ status: 'disabled' }).where(eq(users.id, u.id)); await db.delete(sessions).where(eq(sessions.userId, u.id)); }
  else if (action === 'enable') await db.update(users).set({ status: 'active' }).where(eq(users.id, u.id));
  else if (action === 'unlock') await db.update(users).set({ lockedUntil: null, failedLogins: 0 }).where(eq(users.id, u.id));
  else throw httpError(400, 'Unknown action.');
  await audit(req, `user.${action}`, { resource: 'user', resourceId: u.id });
  res.json({ ok: true });
});

router.post('/:id/reset-password', requireRole('admin'), async (req, res) => {
  const u = await agencyUser(req);
  const temp = tempPassword();
  await db.update(users).set({ passwordHash: await bcrypt.hash(temp, config.BCRYPT_ROUNDS), mustChangePassword: true, failedLogins: 0, lockedUntil: null }).where(eq(users.id, u.id));
  await db.delete(sessions).where(eq(sessions.userId, u.id));
  await audit(req, 'user.password_reset', { resource: 'user', resourceId: u.id });
  res.json({ tempPassword: temp });
});

// Delete removes sign-in and releases future shifts. Care records are retained (HIPAA/state retention rules).
router.delete('/:id', requireRole('admin'), async (req, res) => {
  const u = await agencyUser(req);
  if (u.id === req.user!.id) throw httpError(400, 'You cannot delete your own account.');
  const now = new Date();
  const released = await db.transaction(async (tx) => {
    await tx.update(users).set({ status: 'deleted', email: `deleted-${u.id}-${randomToken(4)}@removed.invalid`, passwordHash: '!', mfaSecretEnc: null, mfaEnabled: false, updatedAt: now }).where(eq(users.id, u.id));
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    if (u.role === 'aide') {
      const rel = await tx.update(shifts).set({ aideId: null, status: 'open', updatedAt: now })
        .where(and(eq(shifts.aideId, u.id), eq(shifts.status, 'scheduled'), gt(shifts.startAt, now))).returning();
      if (rel.length) await tx.insert(shiftEvents).values(rel.map((s) => ({ shiftId: s.id, actorId: req.user!.id, kind: 'released', detail: { reason: 'aide account deleted' } })));
      return rel;
    }
    if (u.role === 'client') await tx.update(shifts).set({ status: 'cancelled', cancelledBy: req.user!.id, cancelReason: 'Client account deleted', updatedAt: now })
      .where(and(eq(shifts.clientId, u.id), inArray(shifts.status, ['open', 'scheduled', 'requested']), gt(shifts.startAt, now)));
    return [];
  });
  for (const s of released) await broadcastOpenShift(s, 'new');
  await audit(req, 'user.delete', { resource: 'user', resourceId: u.id, detail: { role: u.role, releasedShifts: released.length } });
  res.json({ ok: true, releasedShifts: released.length });
});

// ---------- photos ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

export function sniffImage(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
/** Remove EXIF/XMP (APP1) and IPTC (APP13) segments so GPS location and device data are not stored. */
export function stripJpegMetadata(buf: Buffer) {
  const out = [buf.subarray(0, 2)]; let i = 2;
  while (i < buf.length - 4 && buf[i] === 0xff) {
    const marker = buf[i + 1]!;
    if (marker === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); }
    const len = buf.readUInt16BE(i + 2);
    if (marker !== 0xe1 && marker !== 0xed) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return buf;
}

router.post('/:id/photo', upload.single('photo'), async (req, res) => {
  const [u] = await db.select().from(users).where(eq(users.id, idParam(req.params.id)));
  const me = req.user!;
  if (!u || u.agencyId !== me.agencyId || (me.role !== 'admin' && me.id !== u.id)) throw httpError(404, 'Person not found.');
  if (!req.file) throw httpError(400, 'Choose a photo to upload.');
  const kind = sniffImage(req.file.buffer);
  if (!kind) throw httpError(400, 'Upload a JPG, PNG, or WebP image.');
  const data = kind === 'jpg' ? stripJpegMetadata(req.file.buffer) : req.file.buffer;
  const name = `${randomToken(18)}.${kind}`;
  fs.writeFileSync(path.join(config.UPLOAD_DIR, name), data, { mode: 0o600 });
  if (u.photoFile) fs.rmSync(path.join(config.UPLOAD_DIR, path.basename(u.photoFile)), { force: true });
  await db.update(users).set({ photoFile: name }).where(eq(users.id, u.id));
  await audit(req, 'user.photo_upload', { resource: 'user', resourceId: u.id });
  res.json({ ok: true });
});

router.get('/:id/photo', async (req, res) => {
  const [u] = await db.select().from(users).where(eq(users.id, idParam(req.params.id)));
  if (!u?.photoFile || (await accessLevel(req.user!, u)) === 'none') return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=300');
  res.sendFile(path.resolve(config.UPLOAD_DIR, path.basename(u.photoFile)));
});
