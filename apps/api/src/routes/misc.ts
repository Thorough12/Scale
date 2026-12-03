// Live events, notifications, translation, admin dashboard and the access log.
import { Router } from 'express';
import { and, desc, eq, gte, inArray, isNull, like, lt, or, sql } from 'drizzle-orm';
import { translateSchema } from '@hearth/shared';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { audit, verifyChain } from '../lib/audit.js';
import { parse } from '../middleware/validate.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { addStream } from '../realtime/bus.js';
import { translate, translationEnabled, LANGUAGES } from '../services/translate.js';

const { notifications, shifts, users, callCampaigns, shiftEvents, auditLog, sessions } = schema;
export const router = Router();

// ---------- live events (Server-Sent Events) ----------
router.get('/events', requireAuth, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  const remove = addStream(req.user!.id, res);
  const hash = req.sessionHash!;
  // Close the stream when the session expires so the browser signs out.
  const ping = setInterval(async () => {
    const [s] = await db.select({ lastSeen: sessions.lastSeen }).from(sessions).where(eq(sessions.tokenHash, hash));
    if (!s || Date.now() - s.lastSeen > config.SESSION_IDLE_MINUTES * 60e3) { res.write('event: session_expired\ndata: {}\n\n'); res.end(); return; }
    res.write(': ping\n\n');
  }, 20000);
  req.on('close', () => { clearInterval(ping); remove(); });
});

// ---------- notifications ----------
router.get('/notifications', requireAuth, async (req, res) => {
  const items = await db.select().from(notifications).where(eq(notifications.userId, req.user!.id)).orderBy(desc(notifications.id)).limit(50);
  const [u] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
  res.json({ items: items.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read_at: n.readAt, created_at: n.createdAt })), unread: u!.n });
});
router.post('/notifications/read', requireAuth, async (req, res) => {
  const id = Number(req.body?.id);
  await db.update(notifications).set({ readAt: new Date() })
    .where(and(eq(notifications.userId, req.user!.id), isNull(notifications.readAt), id ? eq(notifications.id, id) : undefined));
  res.json({ ok: true });
});

// ---------- translation ----------
router.get('/translate/languages', requireAuth, (_req, res) => res.json({ languages: LANGUAGES, enabled: translationEnabled() }));
router.post('/translate', requireAuth, async (req, res) => {
  const b = parse(translateSchema, req.body);
  if (!b.text.trim()) return res.json({ text: '' });
  const r = await translate(b.text, b.target, b.source);
  await audit(req, 'translate', { detail: { target: b.target, chars: b.text.length, provider: r.provider } });
  res.json(r);
});

// ---------- dashboard ----------
router.get('/dashboard', requireRole('admin'), async (req, res) => {
  const a = req.user!.agencyId;
  const tzNow = new Date(new Date().toLocaleString('en-US', { timeZone: config.TIMEZONE }));
  const offset = tzNow.getTime() - Date.now();
  const dayStart = new Date(new Date(tzNow).setHours(0, 0, 0, 0) - offset);
  const dayEnd = new Date(dayStart.getTime() + 864e5), weekEnd = new Date(dayStart.getTime() + 7 * 864e5), now = new Date();
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;
  const cnt = sql<number>`count(*)::int`;
  res.json({
    today: await n(db.select({ n: cnt }).from(shifts).where(and(eq(shifts.agencyId, a), inArray(shifts.status, ['scheduled', 'open', 'completed']), gte(shifts.startAt, dayStart), lt(shifts.startAt, dayEnd)))),
    openWeek: await n(db.select({ n: cnt }).from(shifts).where(and(eq(shifts.agencyId, a), eq(shifts.status, 'open'), gte(shifts.startAt, now), lt(shifts.startAt, weekEnd)))),
    requests: await n(db.select({ n: cnt }).from(shifts).where(and(eq(shifts.agencyId, a), eq(shifts.status, 'requested')))),
    callingNow: await n(db.select({ n: cnt }).from(callCampaigns).innerJoin(shifts, eq(shifts.id, callCampaigns.shiftId)).where(and(eq(shifts.agencyId, a), eq(callCampaigns.status, 'active')))),
    hoursWeek: Math.round((await db.select({ h: sql<number>`coalesce(sum(extract(epoch from (${shifts.endAt} - ${shifts.startAt})) / 3600), 0)::float` }).from(shifts)
      .where(and(eq(shifts.agencyId, a), eq(shifts.status, 'scheduled'), gte(shifts.startAt, dayStart), lt(shifts.startAt, weekEnd))))[0]!.h),
    aides: await n(db.select({ n: cnt }).from(users).where(and(eq(users.agencyId, a), eq(users.role, 'aide'), eq(users.status, 'active')))),
    clients: await n(db.select({ n: cnt }).from(users).where(and(eq(users.agencyId, a), eq(users.role, 'client'), eq(users.status, 'active')))),
    calloffsWeek: await n(db.select({ n: cnt }).from(shiftEvents).innerJoin(shifts, eq(shifts.id, shiftEvents.shiftId))
      .where(and(eq(shifts.agencyId, a), eq(shiftEvents.kind, 'calloff'), gte(shiftEvents.createdAt, new Date(Date.now() - 7 * 864e5))))),
  });
});

// ---------- access log ----------
router.get('/audit', requireRole('admin'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const before = Number(req.query.before) || 2 ** 31 - 1;
  const q = typeof req.query.action === 'string' && req.query.action ? `%${req.query.action}%` : '%';
  const items = await db.select({
    id: auditLog.id, ts: auditLog.ts, action: auditLog.action, resource: auditLog.resource, resource_id: auditLog.resourceId, outcome: auditLog.outcome,
    ip: auditLog.ip, first_name: users.firstName, last_name: users.lastName, role: users.role,
  }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(or(eq(auditLog.agencyId, req.user!.agencyId), isNull(auditLog.agencyId)), lt(auditLog.id, before), or(like(auditLog.action, q), like(auditLog.outcome, q))))
    .orderBy(desc(auditLog.id)).limit(limit);
  const chain = await verifyChain();
  await audit(req, 'audit.view');
  res.json({ items, chain });
});
