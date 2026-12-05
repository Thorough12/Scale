// Open-shift broadcasting and the automated call-out cascade.
//
// When an aide calls off (or a new open shift is posted), every free, active aide within the dispatch
// radius of the client is notified (in app + SMS). For call-offs the system also calls nearby aides one
// at a time, nearest first. Ring timers are BullMQ delayed jobs; the first aide to accept is assigned and
// every other call stops. Postgres row locks and advisory locks make concurrent accepts/claims safe.
import { and, asc, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import type { PublicShiftSummary, Campaign } from '@swift/shared';
import { config } from '../config.js';
import { db, schema, type Tx } from '../db/index.js';
import { milesBetween, round1 } from '../lib/geo.js';
import { httpError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { publish } from '../realtime/bus.js';
import { notify, queueSms } from './notify.js';
import { dispatchQueue, outboundQueue, timeoutJobId, cancelTimeout } from './queues.js';
import { twilioEnabled } from './telephony.js';

const { shifts, users, callCampaigns, callAttempts, shiftEvents } = schema;
type ShiftRow = typeof shifts.$inferSelect;
type Exec = typeof db | Tx;

// Advisory-lock namespaces
const LOCK_AIDE = 1, LOCK_CAMPAIGN = 2;

export function fmtWhen(s: { startAt: Date; endAt: Date }) {
  const tz = config.TIMEZONE;
  const day = s.startAt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz });
  const t = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  return `${day}, ${t(s.startAt)}–${t(s.endAt)}`;
}

export async function hasConflict(x: Exec, aideId: number, startAt: Date, endAt: Date, ignoreShiftId = 0) {
  const r = await x.select({ id: shifts.id }).from(shifts).where(and(
    eq(shifts.aideId, aideId), ne(shifts.id, ignoreShiftId), eq(shifts.status, 'scheduled'), lt(shifts.startAt, endAt), gt(shifts.endAt, startAt),
  )).limit(1);
  return r.length > 0;
}

export async function adminIds(agencyId: number) {
  const r = await db.select({ id: users.id }).from(users).where(and(eq(users.agencyId, agencyId), eq(users.role, 'admin'), eq(users.status, 'active')));
  return r.map((x) => x.id);
}

export type RankedAide = { id: number; firstName: string; lastName: string; city: string | null; photoFile: string | null; lat: number | null; lng: number | null; distanceMi: number | null; conflict: boolean };

/** Active aides ranked by distance from the shift's client, with a double-booking flag. */
export async function rankAides(shift: ShiftRow, { radius = config.DISPATCH_RADIUS_MILES, excludeIds = [] as number[] } = {}): Promise<RankedAide[]> {
  const [client] = await db.select({ lat: users.lat, lng: users.lng }).from(users).where(eq(users.id, shift.clientId));
  const aides = await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, city: users.city, photoFile: users.photoFile, lat: users.lat, lng: users.lng })
    .from(users).where(and(eq(users.agencyId, shift.agencyId), eq(users.role, 'aide'), eq(users.status, 'active')));
  // Busy aides in one query instead of one per aide
  const busy = new Set((await db.select({ aideId: shifts.aideId }).from(shifts).where(and(
    eq(shifts.status, 'scheduled'), ne(shifts.id, shift.id), lt(shifts.startAt, shift.endAt), gt(shifts.endAt, shift.startAt),
  ))).map((r) => r.aideId));
  return aides
    .filter((a) => !excludeIds.includes(a.id))
    .map((a) => ({ ...a, distanceMi: milesBetween(client, a), conflict: busy.has(a.id) }))
    .filter((a) => radius === Infinity || (a.distanceMi != null && a.distanceMi <= radius))
    .sort((a, b) => (a.distanceMi ?? 1e9) - (b.distanceMi ?? 1e9));
}

/** Minimum-necessary description of a shift for aides who are not assigned to it. */
export async function publicShiftSummary(shift: ShiftRow, aide?: { lat: number | null; lng: number | null }): Promise<PublicShiftSummary> {
  const [c] = await db.select({ firstName: users.firstName, lastName: users.lastName, city: users.city, lat: users.lat, lng: users.lng }).from(users).where(eq(users.id, shift.clientId));
  return {
    id: shift.id, start_at: shift.startAt.toISOString(), end_at: shift.endAt.toISOString(), care_type: shift.careType,
    client_label: `${c!.firstName} ${c!.lastName[0]}.`, city: c!.city, distance_mi: aide ? round1(milesBetween(c, aide)) : null,
  };
}

export async function broadcastOpenShift(shift: ShiftRow, reason: 'calloff' | 'new', { excludeIds = [] as number[] } = {}) {
  const aides = (await rankAides(shift, { excludeIds })).filter((a) => !a.conflict);
  const when = fmtWhen(shift);
  const [c] = await db.select({ city: users.city, agencyId: users.agencyId }).from(users).where(eq(users.id, shift.clientId));
  const [agency] = c ? await db.select({ name: schema.agencies.name }).from(schema.agencies).where(eq(schema.agencies.id, c.agencyId)) : [];
  // Carriers require the sender's name and opt-out wording; no client details ever go in a text.
  const sms = `${agency?.name ?? 'Swift'}: ${reason === 'calloff' ? 'Coverage needed' : 'New case'} near you, ${when}. Open Swift to view and claim. Reply STOP to opt out.`;
  await Promise.all(aides.map(async (a) => {
    const d = round1(a.distanceMi);
    await notify(a.id, {
      kind: 'open_shift', title: reason === 'calloff' ? `Coverage needed ${d} mi away` : `New case ${d} mi away`,
      body: `${shift.careType} · ${when} · ${c?.city ?? ''}`, link: `/open-shifts?shift=${shift.id}`,
    });
    publish(a.id, 'open_shifts_changed', {});
    await queueSms(a.id, sms);
  }));
  return aides.length;
}

// ---------------------------------------------------------------- assignment
export async function assignAide(shiftId: number, aideId: number, actorId: number, via = 'admin') {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(shifts).where(eq(shifts.id, shiftId)).for('update');
    if (!s) throw httpError(404, 'Shift not found.');
    if (!['open', 'scheduled', 'requested'].includes(s.status)) throw httpError(409, 'This shift is no longer available.');
    if (via !== 'admin' && s.status !== 'open') throw httpError(409, 'Another aide just took this shift.');
    const [aide] = await tx.select().from(users).where(and(eq(users.id, aideId), eq(users.role, 'aide'), eq(users.status, 'active'), eq(users.agencyId, s.agencyId)));
    if (!aide) throw httpError(400, 'Choose an active aide from this agency.');
    // Serialise bookings per aide so two simultaneous assignments can't double-book them.
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_AIDE}, ${aideId})`);
    if (await hasConflict(tx, aideId, s.startAt, s.endAt, s.id)) throw httpError(409, `${aide.firstName} already has a shift during this time.`);
    const [updated] = await tx.update(shifts).set({ aideId, status: 'scheduled', updatedAt: new Date() }).where(eq(shifts.id, shiftId)).returning();
    await tx.insert(shiftEvents).values({ shiftId, actorId, kind: s.aideId ? 'reassigned' : 'assigned', detail: { from: s.aideId, to: aideId, via } });
    return { shift: updated!, previous: s.aideId, aide };
  });
}

export async function afterAssigned(r: Awaited<ReturnType<typeof assignAide>>, via: string) {
  const { shift, previous, aide } = r;
  await stopCampaignsForShift(shift.id, aide.id);
  const when = fmtWhen(shift);
  const [client] = await db.select().from(users).where(eq(users.id, shift.clientId));
  await notify(aide.id, { kind: 'assigned', title: `You're scheduled with ${client!.firstName} ${client!.lastName}`, body: when, link: `/schedule?shift=${shift.id}` });
  await notify(client!.id, { kind: 'assigned', title: `${aide.firstName} ${aide.lastName[0]}. will be your caregiver`, body: when, link: `/schedule?shift=${shift.id}` });
  if (previous && previous !== aide.id) await notify(previous, { kind: 'unassigned', title: 'A shift was moved to another caregiver', body: when, link: '/schedule' });
  const admins = await adminIds(shift.agencyId);
  if (via !== 'admin') for (const id of admins)
    await notify(id, { kind: 'filled', title: `Shift filled by ${aide.firstName} ${aide.lastName}`, body: `${client!.firstName} ${client!.lastName} · ${when} · via ${via}`, link: `/schedule?shift=${shift.id}` });
  for (const a of await rankAides(shift, { radius: Infinity })) publish(a.id, 'open_shifts_changed', {});
  for (const id of [...admins, aide.id, client!.id]) publish(id, 'schedule_changed', { shiftId: shift.id });
}

// ---------------------------------------------------------------- call cascade
export async function startCallCampaign(shift: ShiftRow, excludeIds: number[] = []) {
  const candidates = (await rankAides(shift, { excludeIds })).filter((a) => !a.conflict);
  const [c] = await db.insert(callCampaigns).values({ shiftId: shift.id, status: 'active' }).returning();
  if (candidates.length) await db.insert(callAttempts).values(candidates.map((a, i) => ({
    campaignId: c!.id, aideId: a.id, position: i + 1, distanceMi: round1(a.distanceMi), status: 'queued' as const,
  })));
  await audit(null, 'dispatch.campaign_started', { agencyId: shift.agencyId, resource: 'shift', resourceId: shift.id, detail: { candidates: candidates.length } });
  await advance(c!.id);
  return c!.id;
}

/** Ring the next queued aide, or close the campaign. Serialised per campaign. */
export async function advance(campaignId: number): Promise<void> {
  type Next = { attempt: typeof callAttempts.$inferSelect; shift: ShiftRow } | { exhausted: ShiftRow } | null;
  const next: Next = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_CAMPAIGN}, ${campaignId})`);
    const [c] = await tx.select().from(callCampaigns).where(eq(callCampaigns.id, campaignId));
    if (!c || c.status !== 'active') return null;
    if (await tx.select({ id: callAttempts.id }).from(callAttempts).where(and(eq(callAttempts.campaignId, campaignId), eq(callAttempts.status, 'ringing'))).then((r) => r.length)) return null;
    const [shift] = await tx.select().from(shifts).where(eq(shifts.id, c.shiftId));
    if (shift!.status !== 'open') {
      await tx.update(callCampaigns).set({ status: shift!.status === 'scheduled' ? 'filled' : 'stopped', filledBy: shift!.aideId, endedAt: new Date() }).where(eq(callCampaigns.id, campaignId));
      return null;
    }
    const queued = await tx.select().from(callAttempts).where(and(eq(callAttempts.campaignId, campaignId), eq(callAttempts.status, 'queued'))).orderBy(asc(callAttempts.position));
    for (const a of queued) {
      if (await hasConflict(tx, a.aideId, shift!.startAt, shift!.endAt, shift!.id)) {
        await tx.update(callAttempts).set({ status: 'skipped', endedAt: new Date() }).where(eq(callAttempts.id, a.id));
        continue;
      }
      const [ringing] = await tx.update(callAttempts).set({ status: 'ringing', startedAt: new Date(), channel: twilioEnabled() ? 'voice+app' : 'app' })
        .where(eq(callAttempts.id, a.id)).returning();
      return { attempt: ringing!, shift: shift! };
    }
    await tx.update(callCampaigns).set({ status: 'exhausted', endedAt: new Date() }).where(eq(callCampaigns.id, campaignId));
    return { exhausted: shift! };
  });
  if (!next) { await pushCampaign(campaignId); return; }
  if ('exhausted' in next) {
    const s = next.exhausted;
    const [client] = await db.select().from(users).where(eq(users.id, s.clientId));
    for (const id of await adminIds(s.agencyId))
      await notify(id, { kind: 'unfilled', title: 'Call-out finished without a taker', body: `${client!.firstName} ${client!.lastName} · ${fmtWhen(s)}. Assign someone manually.`, link: `/schedule?shift=${s.id}` });
    await pushCampaign(campaignId);
    return;
  }
  const { attempt, shift } = next;
  const [aide] = await db.select().from(users).where(eq(users.id, attempt.aideId));
  publish(aide!.id, 'incoming_call', { attemptId: attempt.id, ringSeconds: config.CALL_RING_SECONDS, shift: await publicShiftSummary(shift, aide) });
  await dispatchQueue.add('call-timeout', { kind: 'call-timeout', attemptId: attempt.id }, { delay: config.CALL_RING_SECONDS * 1000, jobId: timeoutJobId(attempt.id) });
  if (twilioEnabled()) await outboundQueue.add('voice', { kind: 'voice', userId: aide!.id, attemptId: attempt.id, ringSeconds: config.CALL_RING_SECONDS }, { attempts: 1 });
  await pushCampaign(campaignId);
}

/** End a ringing attempt exactly once (timeout, decline, accept or Twilio status). */
export async function finishAttempt(attemptId: number, status: 'accepted' | 'declined' | 'no_answer') {
  const [a] = await db.update(callAttempts).set({ status, endedAt: new Date() })
    .where(and(eq(callAttempts.id, attemptId), eq(callAttempts.status, 'ringing'))).returning();
  if (!a) return null;
  await cancelTimeout(attemptId);
  publish(a.aideId, 'call_ended', { attemptId, status });
  if (status !== 'accepted') await advance(a.campaignId); else await pushCampaign(a.campaignId);
  return a;
}

/** Aide answers, in app or by pressing 1 on a Twilio call. */
export async function respond(attemptId: number, aideId: number, accept: boolean, via = 'call-out') {
  const [a] = await db.select().from(callAttempts).where(eq(callAttempts.id, attemptId));
  if (!a || a.aideId !== aideId) throw httpError(404, 'This call is no longer active.');
  if (a.status !== 'ringing') throw httpError(409, 'This call has already ended.');
  if (!accept) { await finishAttempt(attemptId, 'declined'); return { accepted: false as const }; }
  const [c] = await db.select().from(callCampaigns).where(eq(callCampaigns.id, a.campaignId));
  try {
    const result = await assignAide(c!.shiftId, aideId, aideId, via);
    await finishAttempt(attemptId, 'accepted');
    await endCampaign(c!.id, 'filled', aideId);
    await afterAssigned(result, via);
    await audit(null, 'dispatch.call_accepted', { userId: aideId, agencyId: result.shift.agencyId, resource: 'shift', resourceId: c!.shiftId });
    return { accepted: true as const, shiftId: c!.shiftId };
  } catch (e) {
    await finishAttempt(attemptId, 'declined');
    throw e;
  }
}

export async function endCampaign(campaignId: number, status: 'filled' | 'stopped', filledBy: number | null = null) {
  await db.update(callCampaigns).set({ status, filledBy, endedAt: new Date() }).where(and(eq(callCampaigns.id, campaignId), eq(callCampaigns.status, 'active')));
  const open = await db.update(callAttempts).set({ status: 'skipped', endedAt: new Date() })
    .where(and(eq(callAttempts.campaignId, campaignId), inArray(callAttempts.status, ['ringing', 'queued']))).returning();
  for (const at of open) { await cancelTimeout(at.id); publish(at.aideId, 'call_ended', { attemptId: at.id, status: 'skipped' }); }
  await pushCampaign(campaignId);
}

export async function stopCampaignsForShift(shiftId: number, filledBy: number | null = null) {
  const active = await db.select({ id: callCampaigns.id }).from(callCampaigns).where(and(eq(callCampaigns.shiftId, shiftId), eq(callCampaigns.status, 'active')));
  for (const c of active) await endCampaign(c.id, filledBy ? 'filled' : 'stopped', filledBy);
}

export async function campaignView(campaignId: number): Promise<Campaign | null> {
  const [c] = await db.select().from(callCampaigns).where(eq(callCampaigns.id, campaignId));
  if (!c) return null;
  const attempts = await db.select({
    id: callAttempts.id, aide_id: callAttempts.aideId, position: callAttempts.position, distance_mi: callAttempts.distanceMi, status: callAttempts.status,
    channel: callAttempts.channel, started_at: callAttempts.startedAt, ended_at: callAttempts.endedAt, first_name: users.firstName, last_name: users.lastName, photo: users.photoFile,
  }).from(callAttempts).innerJoin(users, eq(users.id, callAttempts.aideId)).where(eq(callAttempts.campaignId, campaignId)).orderBy(asc(callAttempts.position));
  return {
    id: c.id, shift_id: c.shiftId, status: c.status, created_at: c.createdAt.toISOString(), ended_at: c.endedAt?.toISOString() ?? null,
    attempts: attempts.map(({ photo, started_at, ended_at, ...a }) => ({ ...a, has_photo: !!photo, started_at: started_at?.toISOString() ?? null, ended_at: ended_at?.toISOString() ?? null })),
  };
}

async function pushCampaign(campaignId: number) {
  const c = await campaignView(campaignId); if (!c) return;
  const [s] = await db.select({ agencyId: shifts.agencyId }).from(shifts).where(eq(shifts.id, c.shift_id));
  for (const id of await adminIds(s!.agencyId)) publish(id, 'campaign', c);
}

export async function latestCampaignId(shiftId: number) {
  const [c] = await db.select({ id: callCampaigns.id }).from(callCampaigns).where(eq(callCampaigns.shiftId, shiftId)).orderBy(desc(callCampaigns.id)).limit(1);
  return c?.id ?? null;
}

/** Safety net run by the worker: any call ringing far past its timer (e.g. Redis was flushed) is closed. */
export async function sweepStaleAttempts() {
  const cutoff = new Date(Date.now() - (config.CALL_RING_SECONDS + 60) * 1000);
  const stale = await db.select({ id: callAttempts.id }).from(callAttempts).where(and(eq(callAttempts.status, 'ringing'), lt(callAttempts.startedAt, cutoff)));
  for (const s of stale) { logger.warn({ attemptId: s.id }, 'closing stale call attempt'); await finishAttempt(s.id, 'no_answer'); }
  // Campaigns left active with nothing ringing (process died between steps)
  const orphans = await db.execute<{ id: number }>(sql`select c.id from call_campaigns c where c.status = 'active'
    and not exists (select 1 from call_attempts a where a.campaign_id = c.id and a.status = 'ringing')`);
  for (const o of orphans.rows) await advance(o.id);
}
