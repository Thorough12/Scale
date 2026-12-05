// Sign-in, sign-out, password change and TOTP two-step verification.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { and, eq, ne, sql } from 'drizzle-orm';
import { loginSchema, mfaCodeSchema, passwordChangeSchema, passwordProblems, smsConsentSchema } from '@swift/shared';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt, randomToken, safeEqual } from '../lib/crypto.js';
import { totpSecret, totpVerify } from '../lib/totp.js';
import { httpError } from '../lib/errors.js';
import { parse } from '../middleware/validate.js';
import { createSession, destroySession, requireAuth } from '../middleware/session.js';
import { loginLimiter } from '../middleware/rateLimit.js';

const { users, sessions, agencies } = schema;
export const router = Router();
const DUMMY_HASH = bcrypt.hashSync(randomToken(16), config.BCRYPT_ROUNDS);

router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const generic = { error: 'That email and password do not match our records.' };
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email));
  if (!user || user.status !== 'active') {
    await bcrypt.compare(password, DUMMY_HASH); // equalise timing so unknown emails are not detectable
    await audit(req, 'auth.login', { outcome: 'failure', detail: { reason: user ? 'inactive' : 'unknown' } });
    return res.status(401).json(generic);
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await audit(req, 'auth.login', { userId: user.id, agencyId: user.agencyId, outcome: 'failure', detail: { reason: 'locked' } });
    return res.status(423).json({ error: `This account is locked after too many attempts. Try again after ${user.lockedUntil.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: config.TIMEZONE })}, or ask your agency to unlock it.` });
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const fails = user.failedLogins + 1;
    const lock = fails >= config.MAX_FAILED_LOGINS ? new Date(Date.now() + config.LOCKOUT_MINUTES * 60e3) : null;
    await db.update(users).set({ failedLogins: lock ? 0 : fails, lockedUntil: lock }).where(eq(users.id, user.id));
    await audit(req, lock ? 'auth.lockout' : 'auth.login', { userId: user.id, agencyId: user.agencyId, outcome: 'failure', detail: { attempts: fails } });
    return res.status(lock ? 423 : 401).json(lock ? { error: `Too many attempts. This account is locked for ${config.LOCKOUT_MINUTES} minutes.` } : generic);
  }
  await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
  await destroySession(req, res);
  if (user.mfaEnabled) {
    const csrf = await createSession(req, res, user.id, true);
    await audit(req, 'auth.password_ok_mfa_required', { userId: user.id, agencyId: user.agencyId });
    return res.json({ mfaRequired: true, csrf });
  }
  const csrf = await createSession(req, res, user.id);
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await audit(req, 'auth.login', { userId: user.id, agencyId: user.agencyId });
  res.json({ ok: true, csrf, mfaSetupRequired: config.REQUIRE_MFA_FOR_ADMINS && user.role === 'admin' && !user.mfaEnabled });
});

router.post('/mfa/verify', loginLimiter, async (req, res) => {
  const u = req.pendingUser;
  if (!u || !req.sessionRow || !safeEqual(req.get('x-csrf-token') ?? '', req.sessionRow.csrf)) throw httpError(401, 'Start again by signing in with your password.');
  const { code } = parse(mfaCodeSchema, req.body);
  const [row] = await db.select({ s: users.mfaSecretEnc }).from(users).where(eq(users.id, u.id));
  if (!row?.s || !totpVerify(decrypt(row.s)!, code)) {
    await audit(req, 'auth.mfa', { userId: u.id, agencyId: u.agencyId, outcome: 'failure' });
    throw httpError(401, 'That code did not match. Enter the current 6-digit code from your authenticator app.');
  }
  await db.update(sessions).set({ mfaPending: false }).where(eq(sessions.tokenHash, req.sessionHash!));
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
  await audit(req, 'auth.login', { userId: u.id, agencyId: u.agencyId, detail: { mfa: true } });
  res.json({ ok: true });
});

router.post('/logout', async (req, res) => {
  if (req.user) await audit(req, 'auth.logout');
  await destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not signed in', mfaPending: !!req.pendingUser });
  const [agency] = await db.select({ id: agencies.id, name: agencies.name, phone: agencies.phone }).from(agencies).where(eq(agencies.id, req.user.agencyId));
  const u = req.user;
  res.json({
    user: { id: u.id, role: u.role, email: u.email, first_name: u.firstName, last_name: u.lastName, preferred_language: u.preferredLanguage,
      has_photo: !!u.photoFile, city: u.city, mfa_enabled: u.mfaEnabled, must_change_password: u.mustChangePassword,
      sms_consent: u.smsConsent, sms_consent_at: u.smsConsentAt },
    agency, csrf: req.sessionRow!.csrf, idleMinutes: config.SESSION_IDLE_MINUTES, radiusMiles: config.DISPATCH_RADIUS_MILES,
    requireMfa: config.REQUIRE_MFA_FOR_ADMINS && u.role === 'admin' && !u.mfaEnabled,
  });
});

router.get('/demo', (_req, res) => {
  if (!config.DEMO_LOGINS) return res.json({ accounts: [] });
  res.json({ password: 'CareTeam!2026', accounts: [
    { role: 'Agency admin', email: 'admin@brightwater.care', name: 'Dana Whitfield' },
    { role: 'Aide', email: 'maria.lopez@brightwater.care', name: 'Maria Lopez' },
    { role: 'Aide', email: 'lin.chen@brightwater.care', name: 'Lin Chen' },
    { role: 'Client', email: 'walter.green@example.com', name: 'Walter Green' },
  ] });
});

// Text-alert consent. Recorded with time, wording version and an audit entry as proof of opt-in.
router.post('/sms-consent', requireAuth, async (req, res) => {
  const { consent, version } = parse(smsConsentSchema, req.body);
  const at = new Date();
  await db.update(users).set({ smsConsent: consent ? 'granted' : 'declined', smsConsentAt: at, smsConsentVersion: version, updatedAt: at })
    .where(eq(users.id, req.user!.id));
  await audit(req, consent ? 'sms.consent_granted' : 'sms.consent_declined', { resource: 'user', resourceId: req.user!.id, detail: { version } });
  res.json({ ok: true, sms_consent: consent ? 'granted' : 'declined', sms_consent_at: at });
});

router.post('/password', requireAuth, async (req, res) => {
  const { current, next } = parse(passwordChangeSchema, req.body);
  const [row] = await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, req.user!.id));
  if (!(await bcrypt.compare(current, row!.h))) throw httpError(400, 'Your current password is incorrect.');
  const problems = passwordProblems(next);
  if (problems.length) throw httpError(400, `New password needs ${problems.join(', ')}.`);
  if (await bcrypt.compare(next, row!.h)) throw httpError(400, 'Choose a password you have not used for this account.');
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, config.BCRYPT_ROUNDS), mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, req.user!.id));
  await db.delete(sessions).where(and(eq(sessions.userId, req.user!.id), ne(sessions.tokenHash, req.sessionHash!))); // sign out other devices
  await audit(req, 'auth.password_changed');
  res.json({ ok: true });
});

router.post('/mfa/setup', requireAuth, async (req, res) => {
  const secret = totpSecret();
  await db.update(users).set({ mfaSecretEnc: encrypt(secret) }).where(eq(users.id, req.user!.id));
  const [agency] = await db.select({ name: agencies.name }).from(agencies).where(eq(agencies.id, req.user!.agencyId));
  const label = encodeURIComponent(`Swift (${agency!.name})`);
  const uri = `otpauth://totp/${label}:${encodeURIComponent(req.user!.email)}?secret=${secret}&issuer=${label}`;
  res.json({ secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
});
router.post('/mfa/enable', requireAuth, async (req, res) => {
  const { code } = parse(mfaCodeSchema, req.body);
  const [row] = await db.select({ s: users.mfaSecretEnc }).from(users).where(eq(users.id, req.user!.id));
  if (!row?.s || !totpVerify(decrypt(row.s)!, code)) throw httpError(400, 'That code did not match. Check the time on your phone and try the newest code.');
  await db.update(users).set({ mfaEnabled: true }).where(eq(users.id, req.user!.id));
  await audit(req, 'auth.mfa_enabled');
  res.json({ ok: true });
});
router.post('/mfa/disable', requireAuth, async (req, res) => {
  const [row] = await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, req.user!.id));
  if (!(await bcrypt.compare(String(req.body?.password ?? ''), row!.h))) throw httpError(400, 'Your password is incorrect.');
  if (config.REQUIRE_MFA_FOR_ADMINS && req.user!.role === 'admin') throw httpError(400, 'Your agency requires two-step verification for staff accounts.');
  await db.update(users).set({ mfaEnabled: false, mfaSecretEnc: null }).where(eq(users.id, req.user!.id));
  await audit(req, 'auth.mfa_disabled');
  res.json({ ok: true });
});
