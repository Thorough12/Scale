// Integration tests against real PostgreSQL and Redis, with the background worker running in-process.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, pool, schema } from '../src/db/index.js';
import { redis } from '../src/lib/redis.js';
import { seed } from '../src/db/seed.js';
import { startWorkers } from '../src/worker.js';
import { dispatchQueue, outboundQueue } from '../src/services/queues.js';
import { login, post, waitFor } from './helpers.js';
import { SMS_CONSENT_VERSION } from '@swift/shared';

const app = createApp();
let workers: ReturnType<typeof startWorkers>;
let ids: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => { await redis.flushdb(); ids = await seed(); workers = startWorkers(); });
afterAll(async () => { await workers.stop(); await dispatchQueue.close(); await outboundQueue.close(); await pool.end(); await redis.quit(); });

const upcomingFor = async (aideId: number) => (await db.select().from(schema.shifts)
  .where(and(eq(schema.shifts.aideId, aideId), eq(schema.shifts.status, 'scheduled'), sql`${schema.shifts.startAt} > now() + interval '2 hours'`)).orderBy(schema.shifts.startAt));

describe('authentication', () => {
  it('signs in and returns the session user', async () => {
    const a = await login(app, 'admin@brightwater.care');
    const me = await a.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.role).toBe('admin');
    expect(me.headers['cache-control']).toBe('no-store');
  });
  it('gives the same error for a wrong password and an unknown email', async () => {
    const r1 = await request(app).post('/api/auth/login').send({ email: 'admin@brightwater.care', password: 'nope' });
    const r2 = await request(app).post('/api/auth/login').send({ email: 'nobody@brightwater.care', password: 'nope' });
    expect(r1.status).toBe(401); expect(r2.status).toBe(401); expect(r1.body.error).toBe(r2.body.error);
  });
  it('locks an account after 5 failed attempts', async () => {
    let last = 0;
    for (let i = 0; i < 5; i++) last = (await request(app).post('/api/auth/login').send({ email: 'grace.kim@brightwater.care', password: 'wrong' })).status;
    expect(last).toBe(423);
    expect((await request(app).post('/api/auth/login').send({ email: 'grace.kim@brightwater.care', password: 'CareTeam!2026' })).status).toBe(423);
    await db.update(schema.users).set({ lockedUntil: null, failedLogins: 0 }).where(eq(schema.users.email, 'grace.kim@brightwater.care'));
  });
  it('rejects state changes without the CSRF token', async () => {
    const a = await login(app, 'walter.green@example.com');
    expect((await a.post('/api/messages').send({ recipient_id: ids.admin, body: 'hi' })).status).toBe(403);
  });
  it('expires idle sessions (automatic logoff)', async () => {
    const a = await login(app, 'ana.rodriguez@example.com');
    await db.update(schema.sessions).set({ lastSeen: Date.now() - 16 * 60e3 }).where(eq(schema.sessions.userId, ids.clients[1]!));
    expect((await a.get('/api/auth/me')).status).toBe(401);
  });
  it('enforces the password policy', async () => {
    const a = await login(app, 'eleanor.price@example.com');
    const r = await post(a, '/api/auth/password', { current: 'CareTeam!2026', next: 'weak' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/12 characters/);
  });
});

describe('access control (minimum necessary)', () => {
  it('keeps aides out of admin endpoints and logs the denial', async () => {
    const a = await login(app, 'maria.lopez@brightwater.care');
    expect((await a.get('/api/audit')).status).toBe(403);
    const [row] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'access.denied')).orderBy(sql`id desc`).limit(1);
    expect(row?.outcome).toBe('denied');
  });
  it('shows an aide care details only for clients they serve', async () => {
    const maria = await login(app, 'maria.lopez@brightwater.care');
    const own = await maria.get(`/api/users/${ids.clients[1]}`); // Ana: Maria's client
    expect(own.body.phi.care_needs).toBeTruthy();
    expect(own.body.phi.medicaid_id).toBeUndefined();
    const other = await maria.get(`/api/users/${ids.clients[7]}`); // Thanh: not Maria's client
    expect(other.status).toBe(200);
    expect(other.body.phi).toBeUndefined();
  });
  it('does not let clients list other clients', async () => {
    const w = await login(app, 'walter.green@example.com');
    const r = await w.get('/api/users?role=client');
    expect(r.body).toHaveLength(0);
  });
  it('stores messages encrypted at rest', async () => {
    const w = await login(app, 'walter.green@example.com');
    expect((await post(w, '/api/messages', { recipient_id: ids.admin, subject: 'Knee pain', body: 'My knee hurts today' })).status).toBe(201);
    const [raw] = (await pool.query("select subject_enc, body_enc from messages order by id desc limit 1")).rows;
    expect(JSON.stringify(raw)).not.toMatch(/knee/i);
  });
});

describe('scheduling and dispatch', () => {
  beforeEach(async () => { await db.update(schema.callCampaigns).set({ status: 'stopped' }).where(eq(schema.callCampaigns.status, 'active')); });

  it('call-off: alerts aides in radius, rings nearest first, decline moves on, accept assigns', async () => {
    const maria = ids.aides[0]!;
    const shift = (await upcomingFor(maria))[0]!;
    const m = await login(app, 'maria.lopez@brightwater.care');
    const r = await post(m, `/api/shifts/${shift.id}/cancel`, { reason: 'Sick' });
    expect(r.status).toBe(200);
    expect(r.body.notified).toBeGreaterThan(0);

    const admin = await login(app, 'admin@brightwater.care');
    const view = async () => (await admin.get(`/api/shifts/${shift.id}`)).body;
    const first = await waitFor(async () => (await view()).campaign?.attempts.find((a: any) => a.status === 'ringing'));
    const attempts = (await view()).campaign.attempts;
    expect(attempts.every((a: any) => a.distance_mi <= 10)).toBe(true);
    expect(attempts.map((a: any) => a.distance_mi)).toEqual([...attempts.map((a: any) => a.distance_mi)].sort((x: number, y: number) => x - y));
    expect(attempts.some((a: any) => a.aide_id === maria)).toBe(false);

    const email = async (id: number) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!.email;
    const a1 = await login(app, await email(first.aide_id));
    expect((await post(a1, `/api/shifts/calls/${first.id}/respond`, { accept: false })).status).toBe(200);

    const second = await waitFor(async () => (await view()).campaign.attempts.find((a: any) => a.status === 'ringing'));
    if (second) {
      const a2 = await login(app, await email(second.aide_id));
      const acc = await post(a2, `/api/shifts/calls/${second.id}/respond`, { accept: true });
      expect(acc.body.accepted).toBe(true);
      const after = await view();
      expect(after.status).toBe('scheduled');
      expect(after.aide.id).toBe(second.aide_id);
      expect(after.campaign.status).toBe('filled');
    }
    // Nearby aides got an in-app alert
    const alerts = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, 'open_shift'));
    expect(alerts.length).toBeGreaterThan(0);
  });

  it('moves to the next aide when a call is not answered (worker timer)', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const open = (await admin.get('/api/shifts/open')).body[0];
    const r = await post(admin, `/api/shifts/${open.id}/callout`);
    expect(r.status).toBe(200);
    const camp = async () => (await admin.get(`/api/shifts/${open.id}`)).body.campaign;
    const firstRinging = await waitFor(async () => (await camp()).attempts.find((a: any) => a.status === 'ringing'));
    const advanced = await waitFor(async () => {
      const c = await camp();
      const moved = c.attempts.some((a: any) => a.status === 'ringing' && a.id !== firstRinging.id) || c.status !== 'active';
      return c.attempts.find((a: any) => a.id === firstRinging.id && a.status === 'no_answer') && moved ? c : null;
    }, 10000);
    expect(advanced.attempts.some((a: any) => a.status === 'ringing') || advanced.status === 'exhausted').toBe(true);
    await post(admin, `/api/shifts/${open.id}/stop-calls`);
  });

  it('lets only one aide win when two claim the same open shift at once', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const start = new Date(Date.now() + 20 * 864e5); start.setUTCHours(3, 0, 0, 0);
    const end = new Date(start.getTime() + 2 * 3600e3);
    const created = await post(admin, '/api/shifts', { client_id: ids.clients[3], start_at: start.toISOString(), end_at: end.toISOString(), care_type: 'Companionship' });
    const shiftId = created.body.ids[0];
    const lin = await login(app, 'lin.chen@brightwater.care'), maria = await login(app, 'maria.lopez@brightwater.care');
    const results = await Promise.all([post(lin, `/api/shifts/${shiftId}/claim`), post(maria, `/api/shifts/${shiftId}/claim`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('prevents double-booking an aide', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const lin = ids.aides[2]!;
    const busy = (await upcomingFor(lin))[0]!;
    const created = await post(admin, '/api/shifts', { client_id: ids.clients[0], start_at: busy.startAt.toISOString(), end_at: busy.endAt.toISOString() });
    const r = await post(admin, `/api/shifts/${created.body.ids[0]}/assign`, { aide_id: lin });
    expect(r.status).toBe(409);
  });

  it('client requests a visit, admin approves, aides in radius are told', async () => {
    const w = await login(app, 'walter.green@example.com');
    const start = new Date(Date.now() + 25 * 864e5), end = new Date(start.getTime() + 3 * 3600e3);
    const req = await post(w, '/api/shifts', { start_at: start.toISOString(), end_at: end.toISOString(), care_type: 'Companionship' });
    expect(req.status).toBe(201);
    const admin = await login(app, 'admin@brightwater.care');
    expect((await admin.get('/api/shifts/requests')).body.some((s: any) => s.id === req.body.ids[0])).toBe(true);
    expect((await post(admin, `/api/shifts/${req.body.ids[0]}/approve`)).status).toBe(200);
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, req.body.ids[0]));
    expect(s!.status).toBe('open');
  });
});

describe('audit trail', () => {
  it('verifies the hash chain and blocks edits', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const r = await admin.get('/api/audit');
    expect(r.body.chain.ok).toBe(true);
    await expect(pool.query("update audit_log set action = 'x' where id = 1")).rejects.toThrow(/append-only/);
    await expect(pool.query('delete from audit_log')).rejects.toThrow(/append-only/);
  });
});

describe('accounts', () => {
  it('admin creates a client with a temporary password that must be changed', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const r = await post(admin, '/api/users', { role: 'client', email: 'new.client@example.com', first_name: 'Nina', last_name: 'Park', city: 'Philadelphia', zip: '19147', lat: 39.935, lng: -75.15, phi: { diagnoses: 'Hypertension' } });
    expect(r.status).toBe(201);
    const nina = await login(app, 'new.client@example.com', r.body.tempPassword);
    expect((await nina.get('/api/auth/me')).body.user.must_change_password).toBe(true);
    expect((await nina.get('/api/shifts')).status).toBe(403); // blocked until the temporary password is replaced
    expect((await post(nina, '/api/auth/password', { current: r.body.tempPassword, next: 'Nina-Strong#2027' })).status).toBe(200);
    expect((await nina.get('/api/shifts')).status).toBe(200);
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, r.body.id));
    expect(row!.phiEnc).not.toContain('Hypertension');
  });
  it('a partial profile update keeps fields that were not sent', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    expect((await admin.put(`/api/users/${ids.admin}`).set('x-csrf-token', admin.csrf).send({ preferred_language: 'es' })).status).toBe(200);
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, ids.admin));
    expect(row!.city).toBe('Philadelphia');
    expect(row!.preferredLanguage).toBe('es');
  });
  it('deleting an aide reopens their future shifts', async () => {
    const admin = await login(app, 'admin@brightwater.care');
    const r = await admin.delete(`/api/users/${ids.aides[7]}`).set('x-csrf-token', admin.csrf);
    expect(r.status).toBe(200);
    expect(r.body.releasedShifts).toBeGreaterThan(0);
    expect((await request(app).post('/api/auth/login').send({ email: 'grace.kim@brightwater.care', password: 'CareTeam!2026' })).status).toBe(401);
  });
});

describe('text-alert consent', () => {
  it('records an aide\'s choice with time, wording version and an audit entry', async () => {
    const m = await login(app, 'maria.lopez@brightwater.care');
    expect((await m.get('/api/auth/me')).body.user.sms_consent).toBeNull();
    const r = await post(m, '/api/auth/sms-consent', { consent: true, version: SMS_CONSENT_VERSION });
    expect(r.status).toBe(200);
    const me = (await m.get('/api/auth/me')).body.user;
    expect(me.sms_consent).toBe('granted');
    expect(me.sms_consent_at).toBeTruthy();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, 'maria.lopez@brightwater.care'));
    expect(u!.smsConsentVersion).toBe(SMS_CONSENT_VERSION);
    const logged = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, 'sms.consent_granted'), eq(schema.auditLog.userId, u!.id)));
    expect(logged.length).toBe(1);
    await post(m, '/api/auth/sms-consent', { consent: false, version: SMS_CONSENT_VERSION });
    expect((await m.get('/api/auth/me')).body.user.sms_consent).toBe('declined');
  });
  it('rejects consent to outdated wording', async () => {
    const m = await login(app, 'lin.chen@brightwater.care');
    expect((await post(m, '/api/auth/sms-consent', { consent: true, version: '2020-01-01' })).status).toBe(400);
  });
  it('serves the privacy policy and text terms publicly, without a session', async () => {
    for (const path of ['/api/legal/privacy', '/api/legal/sms-terms']) {
      const r = await request(app).get(path);
      expect(r.status).toBe(200);
      expect(r.type).toBe('text/html');
      expect(r.text).toContain('Brightwater');
    }
    const terms = await request(app).get('/api/legal/sms-terms');
    expect(terms.text).toMatch(/STOP/);
    expect(terms.text).toMatch(/Message and data rates may apply/);
    expect((await request(app).get('/api/legal/privacy')).text).toMatch(/do not sell, rent or share mobile numbers/);
  });
});
