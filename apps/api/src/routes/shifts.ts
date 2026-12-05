// Scheduling: create, request, approve, assign, reassign, cancel, call off, claim, and the call-out cascade.
import { Router, type Request } from 'express';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, desc, eq, gt, inArray, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import {
  CARE_TYPES, createShiftSchema, updateShiftSchema, reasonSchema, assignSchema, approveSchema, respondSchema, shiftTimesSchema, type Shift,
} from '@swift/shared';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { milesBetween, round1 } from '../lib/geo.js';
import { httpError } from '../lib/errors.js';
import { parse, idParam } from '../middleware/validate.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { publish } from '../realtime/bus.js';
import { notify } from '../services/notify.js';
import { twilioEnabled, smsProvider } from '../services/telephony.js';
import * as D from '../services/dispatch.js';
import type { SessionUser } from '../types/express.js';

const { shifts, users, shiftEvents, callCampaigns } = schema;
export const router = Router();
router.use(requireAuth);

const client = alias(users, 'client');
const aide = alias(users, 'aide');
const baseSelect = () => db.select({
  s: shifts,
  c: { id: client.id, firstName: client.firstName, lastName: client.lastName, city: client.city, lat: client.lat, lng: client.lng, photo: client.photoFile },
  a: { id: aide.id, firstName: aide.firstName, lastName: aide.lastName, photo: aide.photoFile },
}).from(shifts).innerJoin(client, eq(client.id, shifts.clientId)).leftJoin(aide, eq(aide.id, shifts.aideId));
type Joined = Awaited<ReturnType<ReturnType<typeof baseSelect>['execute']>>[number];

function present({ s, c, a }: Joined, viewer: SessionUser): Shift {
  const out: Shift = {
    id: s.id, start_at: s.startAt.toISOString(), end_at: s.endAt.toISOString(), status: s.status, care_type: s.careType, cancel_reason: s.cancelReason,
    client: { id: c.id, first_name: c.firstName, last_name: c.lastName, city: c.city, has_photo: !!c.photo },
    aide: a?.id ? { id: a.id, first_name: a.firstName!, last_name: a.lastName!, has_photo: !!a.photo } : null,
  };
  const involved = viewer.role === 'admin' || viewer.id === s.clientId || viewer.id === s.aideId;
  if (involved) out.notes = s.notesEnc ? decrypt(s.notesEnc) ?? '' : '';
  if (viewer.role === 'aide' && viewer.id !== s.aideId) {
    // Not assigned: minimum necessary only.
    out.client = { id: 0, first_name: c.firstName, last_name: `${c.lastName[0]}.`, city: c.city };
    out.distance_mi = round1(milesBetween(c, viewer));
  }
  return out;
}

// ---------- read ----------
router.get('/', async (req, res) => {
  const me = req.user!;
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 7 * 864e5);
  const to = req.query.to ? new Date(String(req.query.to)) : new Date(Date.now() + 28 * 864e5);
  if (isNaN(+from) || isNaN(+to)) throw httpError(400, 'Invalid date range.');
  const w: (SQL | undefined)[] = [eq(shifts.agencyId, me.agencyId), gt(shifts.endAt, from), lt(shifts.startAt, to)];
  if (me.role === 'aide') w.push(eq(shifts.aideId, me.id));
  if (me.role === 'client') w.push(eq(shifts.clientId, me.id));
  if (me.role === 'admin' && req.query.aideId) w.push(eq(shifts.aideId, Number(req.query.aideId)));
  if (me.role === 'admin' && req.query.clientId) w.push(eq(shifts.clientId, Number(req.query.clientId)));
  if (req.query.hideCancelled === '1') w.push(notInArray(shifts.status, ['cancelled', 'declined']));
  const rows = await baseSelect().where(and(...w)).orderBy(asc(shifts.startAt));
  res.json(rows.map((r) => present(r, me)));
});

router.get('/meta', (_req, res) => res.json({ careTypes: CARE_TYPES, radiusMiles: config.DISPATCH_RADIUS_MILES, ringSeconds: config.CALL_RING_SECONDS, twilio: twilioEnabled(), texting: smsProvider() !== null }));

router.get('/open', async (req, res) => {
  const me = req.user!;
  const rows = await baseSelect().where(and(eq(shifts.agencyId, me.agencyId), eq(shifts.status, 'open'), gt(shifts.startAt, new Date()))).orderBy(asc(shifts.startAt));
  let list = rows.map((r) => present(r, me));
  if (me.role === 'aide') {
    list = list.filter((s) => s.distance_mi != null && s.distance_mi <= config.DISPATCH_RADIUS_MILES);
    for (const s of list) s.conflict = await D.hasConflict(db, me.id, new Date(s.start_at), new Date(s.end_at), s.id);
  }
  if (me.role === 'client') list = list.filter((s) => s.client.id === me.id);
  res.json(list);
});

router.get('/requests', requireRole('admin'), async (req, res) => {
  const rows = await baseSelect().where(and(eq(shifts.agencyId, req.user!.agencyId), eq(shifts.status, 'requested'))).orderBy(asc(shifts.startAt));
  res.json(rows.map((r) => present(r, req.user!)));
});

router.get('/campaigns/active', requireRole('admin'), async (req, res) => {
  const rows = await db.select({ id: callCampaigns.id }).from(callCampaigns).innerJoin(shifts, eq(shifts.id, callCampaigns.shiftId))
    .where(and(eq(shifts.agencyId, req.user!.agencyId), or(eq(callCampaigns.status, 'active'), gt(callCampaigns.endedAt, new Date(Date.now() - 6 * 3600e3)))))
    .orderBy(desc(callCampaigns.id)).limit(10);
  const out = [];
  for (const r of rows) {
    const c = (await D.campaignView(r.id))!;
    const [j] = await baseSelect().where(eq(shifts.id, c.shift_id));
    out.push({ ...c, shift: present(j!, req.user!) });
  }
  res.json(out);
});

async function loadShift(req: Request) {
  const me = req.user!;
  const [j] = await baseSelect().where(and(eq(shifts.id, idParam(req.params.id)), eq(shifts.agencyId, me.agencyId)));
  if (!j) throw httpError(404, 'Shift not found.');
  const s = j.s;
  const visible = me.role === 'admin' || s.clientId === me.id || s.aideId === me.id ||
    (me.role === 'aide' && s.status === 'open' && (milesBetween(j.c, me) ?? Infinity) <= config.DISPATCH_RADIUS_MILES);
  if (!visible) throw httpError(404, 'Shift not found.');
  return j;
}

router.get('/:id', async (req, res) => {
  const j = await loadShift(req), me = req.user!;
  const out: Record<string, unknown> = { ...present(j, me) };
  if (me.role === 'admin') {
    out.events = await db.select({ kind: shiftEvents.kind, detail: shiftEvents.detail, created_at: shiftEvents.createdAt, first_name: users.firstName, last_name: users.lastName })
      .from(shiftEvents).leftJoin(users, eq(users.id, shiftEvents.actorId)).where(eq(shiftEvents.shiftId, j.s.id)).orderBy(desc(shiftEvents.id));
    const cid = await D.latestCampaignId(j.s.id);
    out.campaign = cid ? await D.campaignView(cid) : null;
    out.candidates = (await D.rankAides(j.s, { radius: Infinity, excludeIds: j.s.aideId ? [j.s.aideId] : [] })).slice(0, 25).map((a) => ({
      id: a.id, first_name: a.firstName, last_name: a.lastName, has_photo: !!a.photoFile, city: a.city, distance_mi: round1(a.distanceMi), conflict: a.conflict,
    }));
  }
  await audit(req, 'phi.view', { resource: 'shift', resourceId: j.s.id });
  res.json(out);
});

// ---------- create / request ----------
router.post('/', async (req, res) => {
  const me = req.user!;
  const b = parse(createShiftSchema, req.body);
  parse(shiftTimesSchema, b);
  const start = new Date(b.start_at), end = new Date(b.end_at);
  const notesEnc = b.notes ? encrypt(b.notes) : null;
  if (me.role === 'client') {
    if (start < new Date()) throw httpError(400, 'Choose a time in the future.');
    const [s] = await db.insert(shifts).values({ agencyId: me.agencyId, clientId: me.id, startAt: start, endAt: end, status: 'requested', careType: b.care_type, notesEnc, createdBy: me.id }).returning();
    await db.insert(shiftEvents).values({ shiftId: s!.id, actorId: me.id, kind: 'requested' });
    for (const a of await D.adminIds(me.agencyId)) {
      await notify(a, { kind: 'request', title: `${me.firstName} ${me.lastName} requested a visit`, body: `${b.care_type} · ${D.fmtWhen(s!)}`, link: '/today' });
      publish(a, 'schedule_changed', {});
    }
    await audit(req, 'shift.request', { resource: 'shift', resourceId: s!.id });
    return res.status(201).json({ ids: [s!.id] });
  }
  if (me.role !== 'admin') throw httpError(403, 'Only the agency can create shifts.');
  const [cl] = await db.select().from(users).where(and(eq(users.id, b.client_id ?? 0), eq(users.role, 'client'), eq(users.status, 'active'), eq(users.agencyId, me.agencyId)));
  if (!cl) throw httpError(400, 'Choose a client.');
  const ids: number[] = [], conflicts: string[] = [];
  for (let w = 0; w < b.repeat_weeks; w++) {
    const st = new Date(start.getTime() + w * 7 * 864e5), en = new Date(end.getTime() + w * 7 * 864e5);
    const [s] = await db.insert(shifts).values({ agencyId: me.agencyId, clientId: cl.id, startAt: st, endAt: en, status: 'open', careType: b.care_type, notesEnc, createdBy: me.id }).returning();
    ids.push(s!.id);
    await db.insert(shiftEvents).values({ shiftId: s!.id, actorId: me.id, kind: 'created' });
    if (b.aide_id) {
      try { await D.afterAssigned(await D.assignAide(s!.id, Number(b.aide_id), me.id), 'admin'); continue; }
      catch { conflicts.push(st.toISOString()); }
    }
    await D.broadcastOpenShift(s!, 'new');
  }
  for (const a of await D.adminIds(me.agencyId)) publish(a, 'schedule_changed', {});
  await audit(req, 'shift.create', { resource: 'shift', resourceId: ids.join(','), detail: { weeks: b.repeat_weeks, conflicts: conflicts.length } });
  res.status(201).json({ ids, conflicts });
});

// ---------- admin actions ----------
router.post('/:id/approve', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  const b = parse(approveSchema, req.body);
  const [u] = await db.update(shifts).set({ status: 'open', updatedAt: new Date() }).where(and(eq(shifts.id, s.id), eq(shifts.status, 'requested'))).returning();
  if (!u) throw httpError(409, 'This request was already handled.');
  await db.insert(shiftEvents).values({ shiftId: s.id, actorId: req.user!.id, kind: 'approved' });
  await notify(s.clientId, { kind: 'approved', title: 'Your care request was approved', body: `${D.fmtWhen(u)}. We're matching a caregiver now.`, link: '/schedule' });
  if (b.aide_id) await D.afterAssigned(await D.assignAide(s.id, b.aide_id, req.user!.id), 'admin');
  else await D.broadcastOpenShift(u, 'new');
  await audit(req, 'shift.approve', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

router.post('/:id/decline', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  const { reason } = parse(reasonSchema, req.body);
  const [u] = await db.update(shifts).set({ status: 'declined', cancelReason: reason, cancelledBy: req.user!.id, updatedAt: new Date() })
    .where(and(eq(shifts.id, s.id), eq(shifts.status, 'requested'))).returning();
  if (!u) throw httpError(409, 'This request was already handled.');
  await db.insert(shiftEvents).values({ shiftId: s.id, actorId: req.user!.id, kind: 'declined', detail: { reason } });
  await notify(s.clientId, { kind: 'declined', title: "Your care request couldn't be scheduled", body: reason || 'Contact the agency for other times.', link: '/schedule' });
  await audit(req, 'shift.decline', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

router.post('/:id/assign', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  const { aide_id } = parse(assignSchema, req.body);
  const result = await D.assignAide(s.id, aide_id, req.user!.id);
  await D.afterAssigned(result, 'admin');
  await audit(req, result.previous ? 'shift.reassign' : 'shift.assign', { resource: 'shift', resourceId: s.id, detail: { from: result.previous, to: aide_id } });
  res.json({ ok: true });
});

router.post('/:id/unassign', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  if (s.status !== 'scheduled' || !s.aideId) throw httpError(409, 'This shift has no caregiver to remove.');
  const [u] = await db.update(shifts).set({ aideId: null, status: 'open', updatedAt: new Date() }).where(and(eq(shifts.id, s.id), eq(shifts.status, 'scheduled'))).returning();
  await db.insert(shiftEvents).values({ shiftId: s.id, actorId: req.user!.id, kind: 'unassigned', detail: { aide: s.aideId } });
  await notify(s.aideId, { kind: 'unassigned', title: 'You were taken off a shift', body: D.fmtWhen(u!), link: '/schedule' });
  publish(s.aideId, 'schedule_changed', {});
  const notified = await D.broadcastOpenShift(u!, 'new', { excludeIds: [s.aideId] });
  await audit(req, 'shift.unassign', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true, notified });
});

router.post('/:id/callout', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  if (s.status !== 'open') throw httpError(409, 'Only open shifts can be called out.');
  if ((await db.select({ id: callCampaigns.id }).from(callCampaigns).where(and(eq(callCampaigns.shiftId, s.id), eq(callCampaigns.status, 'active')))).length)
    throw httpError(409, 'Calls are already going out for this shift.');
  const id = await D.startCallCampaign(s);
  await audit(req, 'dispatch.callout_manual', { resource: 'shift', resourceId: s.id });
  res.json({ campaignId: id });
});

router.post('/:id/stop-calls', requireRole('admin'), async (req, res) => {
  const { s } = await loadShift(req);
  await D.stopCampaignsForShift(s.id);
  await audit(req, 'dispatch.callout_stopped', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

router.put('/:id', requireRole('admin'), async (req, res) => {
  const { s, a } = await loadShift(req);
  if (!['open', 'scheduled', 'requested'].includes(s.status)) throw httpError(409, 'Cancelled or completed shifts cannot be edited.');
  const b = parse(updateShiftSchema, req.body);
  const t = parse(shiftTimesSchema, { start_at: b.start_at ?? s.startAt.toISOString(), end_at: b.end_at ?? s.endAt.toISOString() });
  const start = new Date(t.start_at), end = new Date(t.end_at);
  if (s.aideId && await D.hasConflict(db, s.aideId, start, end, s.id)) throw httpError(409, `${a?.firstName} already has a shift at that time.`);
  const [u] = await db.update(shifts).set({
    startAt: start, endAt: end, careType: b.care_type ?? s.careType,
    notesEnc: b.notes !== undefined ? (b.notes ? encrypt(b.notes) : null) : s.notesEnc, updatedAt: new Date(),
  }).where(eq(shifts.id, s.id)).returning();
  await db.insert(shiftEvents).values({ shiftId: s.id, actorId: req.user!.id, kind: 'edited' });
  for (const uid of [s.clientId, s.aideId].filter((x): x is number => !!x)) {
    await notify(uid, { kind: 'changed', title: 'A visit time changed', body: D.fmtWhen(u!), link: `/schedule?shift=${s.id}` });
    publish(uid, 'schedule_changed', { shiftId: s.id });
  }
  await audit(req, 'shift.update', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

// ---------- cancel / call off ----------
router.post('/:id/cancel', async (req, res) => {
  const j = await loadShift(req), s = j.s, me = req.user!;
  const { reason } = parse(reasonSchema, req.body);
  if (!['open', 'scheduled', 'requested'].includes(s.status)) throw httpError(409, 'This shift is already cancelled or finished.');
  if (s.endAt < new Date()) throw httpError(409, 'This shift has already ended.');
  const admins = await D.adminIds(me.agencyId);

  if (me.role === 'aide') {
    // Call-off: the shift reopens, nearby aides are alerted, and the phone cascade starts.
    if (s.aideId !== me.id) throw httpError(403, 'You can only call off your own shifts.');
    const [u] = await db.update(shifts).set({ aideId: null, status: 'open', updatedAt: new Date() })
      .where(and(eq(shifts.id, s.id), eq(shifts.aideId, me.id), eq(shifts.status, 'scheduled'))).returning();
    if (!u) throw httpError(409, 'This shift changed. Refresh and try again.');
    await db.insert(shiftEvents).values({ shiftId: s.id, actorId: me.id, kind: 'calloff', detail: { reason } });
    const when = D.fmtWhen(u);
    await notify(s.clientId, { kind: 'calloff', title: 'Your caregiver can no longer make it', body: `${when}. We're finding a replacement now.`, link: '/schedule' });
    publish(s.clientId, 'schedule_changed', {});
    for (const a of admins) {
      await notify(a, { kind: 'calloff', title: `${me.firstName} ${me.lastName} called off`, body: `${j.c.firstName} ${j.c.lastName} · ${when}${reason ? ` · “${reason}”` : ''}. Calling nearby aides now.`, link: `/schedule?shift=${s.id}` });
      publish(a, 'schedule_changed', {});
    }
    const notified = await D.broadcastOpenShift(u, 'calloff', { excludeIds: [me.id] });
    const campaignId = await D.startCallCampaign(u, [me.id]);
    await audit(req, 'shift.calloff', { resource: 'shift', resourceId: s.id, detail: { notified, campaignId } });
    return res.json({ ok: true, notified, campaignId });
  }

  if (me.role === 'client' && s.clientId !== me.id) throw httpError(403, 'You can only cancel your own visits.');
  const [u] = await db.update(shifts).set({ status: 'cancelled', cancelledBy: me.id, cancelReason: reason, updatedAt: new Date() })
    .where(and(eq(shifts.id, s.id), inArray(shifts.status, ['open', 'scheduled', 'requested']))).returning();
  if (!u) throw httpError(409, 'This shift changed. Refresh and try again.');
  await db.insert(shiftEvents).values({ shiftId: s.id, actorId: me.id, kind: 'cancelled', detail: { reason } });
  await D.stopCampaignsForShift(s.id);
  const who = me.role === 'client' ? `${me.firstName} ${me.lastName}` : 'The agency';
  const when = D.fmtWhen(u);
  if (s.aideId) { await notify(s.aideId, { kind: 'cancelled', title: `${who} cancelled a visit`, body: `${j.c.firstName} ${j.c.lastName[0]}. · ${when}`, link: '/schedule' }); publish(s.aideId, 'schedule_changed', {}); }
  if (me.role === 'admin') { await notify(s.clientId, { kind: 'cancelled', title: 'A care visit was cancelled', body: `${when}${reason ? ` · ${reason}` : ''}`, link: '/schedule' }); publish(s.clientId, 'schedule_changed', {}); }
  else for (const a of admins) await notify(a, { kind: 'cancelled', title: `${who} cancelled a visit`, body: `${when}${reason ? ` · “${reason}”` : ''}`, link: `/schedule?shift=${s.id}` });
  for (const a of admins) publish(a, 'schedule_changed', {});
  await audit(req, 'shift.cancel', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

// ---------- aide claims an open shift ----------
router.post('/:id/claim', requireRole('aide'), async (req, res) => {
  const { s } = await loadShift(req);
  const result = await D.assignAide(s.id, req.user!.id, req.user!.id, 'open-shift board');
  await D.afterAssigned(result, 'open-shift board');
  await audit(req, 'shift.claim', { resource: 'shift', resourceId: s.id });
  res.json({ ok: true });
});

// ---------- aide answers an in-app call ----------
router.post('/calls/:attemptId/respond', requireRole('aide'), async (req, res) => {
  const { accept } = parse(respondSchema, req.body);
  const r = await D.respond(idParam(req.params.attemptId), req.user!.id, accept, 'call-out');
  await audit(req, r.accepted ? 'dispatch.accept' : 'dispatch.decline', { resource: 'call_attempt', resourceId: String(req.params.attemptId) });
  res.json(r);
});

void sql;
