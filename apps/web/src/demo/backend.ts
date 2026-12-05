// Demo backend: answers the same API calls as the real server, inside the browser, with sample data.
// Used only by the demo build (VITE_DEMO=1). Nothing here leaves the viewer's browser.
import { CARE_TYPES, LANGUAGES, LANGUAGE_CODES, PHI_FIELDS, SELF_EDITABLE_FIELDS, passwordProblems } from '@swift/shared';
import { seedDemo, DEMO_PASSWORD, type DUser, type DShift } from './seed';

const RADIUS = 10, RING_SECONDS = 15;
const err = (status: number, message: string, data?: unknown) => Object.assign(new Error(message), { status, data });

type DMsg = { id: number; sender: number; recipient: number; parent: number | null; subject: string; body: string; lang: string; created: string; read: string | null; sDel: boolean; rDel: boolean };
type DNote = { id: number; user: number; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
type DAttempt = { id: number; campaign: number; aide: number; position: number; distance_mi: number | null; status: string; started_at: string | null; ended_at: string | null };
type DCampaign = { id: number; shift: number; status: string; created_at: string; ended_at: string | null };
type DEvent = { shift: number; actor: number | null; kind: string; detail: any; created_at: string };
type DAudit = { id: number; ts: string; user: number | null; action: string; resource: string | null; resource_id: string | null; outcome: string; ip: string };

const db = seedDemo();
const messages: DMsg[] = db.messages;
const notes: DNote[] = db.notifications;
const events: DEvent[] = [];
const campaigns: DCampaign[] = [];
const attempts: DAttempt[] = [];
const auditLog: DAudit[] = [];
const photos: Record<number, string> = ((window as any).__swiftDemoPhotos = {});
// Read-only handle for automated tests of the demo.
(window as any).__swiftDemo = { attempts: () => attempts.map((a) => ({ ...a, email: user(a.aide)?.email })) };
let seq = 10_000;
const nextId = () => ++seq;
let me: DUser | null = null;
const timers = new Map<number, number>();
const now = () => new Date().toISOString();

// ---------- helpers ----------
function emit(userId: number, type: string, data: unknown = {}) {
  if (me?.id === userId) setTimeout(() => window.dispatchEvent(new CustomEvent('swift:demo-event', { detail: { type, data } })), 0);
}
function notify(userId: number, n: { kind: string; title: string; body?: string; link?: string }) {
  const row: DNote = { id: nextId(), user: userId, kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null, read_at: null, created_at: now() };
  notes.unshift(row);
  emit(userId, 'notification', row);
}
function audit(action: string, resource: string | null = null, resourceId: unknown = null, outcome = 'success') {
  auditLog.unshift({ id: nextId(), ts: now(), user: me?.id ?? null, action, resource, resource_id: resourceId == null ? null : String(resourceId), outcome, ip: 'demo browser' });
}
const user = (id: number | null | undefined) => db.users.find((u) => u.id === id);
const admins = () => db.users.filter((u) => u.role === 'admin' && u.status === 'active');
const miles = (a?: DUser, b?: DUser) => {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 3958.8, r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng! - a.lng!);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
};
const when = (s: DShift) => {
  const d = new Date(s.start_at), e = new Date(s.end_at);
  const t = (x: Date) => x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${t(d)}–${t(e)}`;
};
const conflict = (aideId: number, s: { start_at: string; end_at: string; id?: number }) =>
  db.shifts.some((x) => x.aide === aideId && x.id !== s.id && x.status === 'scheduled' && x.start_at < s.end_at && x.end_at > s.start_at);
const ref = (u: DUser) => ({ id: u.id, first_name: u.first_name, last_name: u.last_name, has_photo: !!photos[u.id], role: u.role, city: u.city });
const linked = (aideId: number, clientId: number) => db.shifts.some((s) => s.aide === aideId && s.client === clientId && ['scheduled', 'completed'].includes(s.status));
const event = (shift: number, kind: string, detail: any = null, actor: number | null = me?.id ?? null) => events.push({ shift, actor, kind, detail, created_at: now() });
function changed() { for (const u of db.users) emit(u.id, 'schedule_changed', {}); }

function presentShift(s: DShift, viewer: DUser) {
  const c = user(s.client)!, a = user(s.aide);
  const out: any = { id: s.id, start_at: s.start_at, end_at: s.end_at, status: s.status, care_type: s.care_type, cancel_reason: s.cancel_reason ?? null,
    client: ref(c), aide: a ? ref(a) : null };
  if (viewer.role === 'admin' || viewer.id === s.client || viewer.id === s.aide) out.notes = s.notes ?? '';
  if (viewer.role === 'aide' && viewer.id !== s.aide) { out.client = { id: 0, first_name: c.first_name, last_name: `${c.last_name[0]}.`, city: c.city }; out.distance_mi = miles(c, viewer); }
  return out;
}
function rank(s: DShift, radius = RADIUS, exclude: number[] = []) {
  const c = user(s.client)!;
  return db.users.filter((u) => u.role === 'aide' && u.status === 'active' && !exclude.includes(u.id))
    .map((u) => ({ u, d: miles(c, u), conflict: conflict(u.id, s) }))
    .filter((x) => radius === Infinity || (x.d != null && x.d <= radius))
    .sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
}
function accessLevel(viewer: DUser, t: DUser) {
  if (viewer.id === t.id || viewer.role === 'admin') return 'full';
  if (t.role === 'admin') return 'basic';
  if (viewer.role === 'aide' && t.role === 'client' && linked(viewer.id, t.id)) return 'care';
  if (viewer.role === 'client' && t.role === 'aide' && linked(t.id, viewer.id)) return 'caregiver';
  return 'basic';
}
function presentUser(u: DUser, lvl: string) {
  const base = { id: u.id, role: u.role, first_name: u.first_name, last_name: u.last_name, has_photo: !!photos[u.id], preferred_language: u.preferred_language, status: u.status };
  if (lvl === 'basic') return base;
  if (lvl === 'caregiver') return { ...base, phi: { languages_spoken: u.phi.languages_spoken, certifications: u.phi.certifications, gender: u.phi.gender } };
  if (lvl === 'care') return { ...base, city: u.city, zip: u.zip, phi: Object.fromEntries(['phone', 'street', 'unit', 'state', 'languages_spoken', 'emergency_name', 'emergency_relationship', 'emergency_phone', 'allergies', 'mobility', 'care_needs', 'diagnoses'].map((k) => [k, u.phi[k]])) };
  return { ...base, email: u.email, city: u.city, zip: u.zip, lat: u.lat, lng: u.lng, phi: { ...u.phi }, mfa_enabled: false, last_login_at: u.last_login_at ?? null, created_at: u.created_at, locked: false };
}

// ---------- dispatch ----------
function broadcast(s: DShift, reason: 'calloff' | 'new', exclude: number[] = []) {
  const list = rank(s, RADIUS, exclude).filter((x) => !x.conflict);
  for (const { u, d } of list) {
    notify(u.id, { kind: 'open_shift', title: reason === 'calloff' ? `Coverage needed ${d} mi away` : `New case ${d} mi away`, body: `${s.care_type} · ${when(s)} · ${user(s.client)!.city}`, link: `/open-shifts?shift=${s.id}` });
    emit(u.id, 'open_shifts_changed');
  }
  return list.length;
}
function assign(shiftId: number, aideId: number, via = 'admin') {
  const s = db.shifts.find((x) => x.id === shiftId);
  if (!s) throw err(404, 'Shift not found.');
  if (!['open', 'scheduled', 'requested'].includes(s.status)) throw err(409, 'This shift is no longer available.');
  if (via !== 'admin' && s.status !== 'open') throw err(409, 'Another aide just took this shift.');
  const a = user(aideId);
  if (!a || a.role !== 'aide' || a.status !== 'active') throw err(400, 'Choose an active aide.');
  if (conflict(aideId, s)) throw err(409, `${a.first_name} already has a shift during this time.`);
  const prev = s.aide;
  s.aide = aideId; s.status = 'scheduled';
  event(s.id, prev ? 'reassigned' : 'assigned', { from: prev, to: aideId, via }, via === 'admin' ? me?.id ?? null : aideId);
  stopCampaigns(s.id, aideId);
  const c = user(s.client)!;
  notify(aideId, { kind: 'assigned', title: `You're scheduled with ${c.first_name} ${c.last_name}`, body: when(s), link: `/schedule?shift=${s.id}` });
  notify(c.id, { kind: 'assigned', title: `${a.first_name} ${a.last_name[0]}. will be your caregiver`, body: when(s), link: `/schedule?shift=${s.id}` });
  if (prev && prev !== aideId) notify(prev, { kind: 'unassigned', title: 'A shift was moved to another caregiver', body: when(s), link: '/schedule' });
  if (via !== 'admin') for (const ad of admins()) notify(ad.id, { kind: 'filled', title: `Shift filled by ${a.first_name} ${a.last_name}`, body: `${c.first_name} ${c.last_name} · ${when(s)} · via ${via}`, link: `/schedule?shift=${s.id}` });
  changed();
  return s;
}
function campaignView(c: DCampaign) {
  return { id: c.id, shift_id: c.shift, status: c.status, created_at: c.created_at, ended_at: c.ended_at,
    attempts: attempts.filter((a) => a.campaign === c.id).sort((a, b) => a.position - b.position).map((a) => {
      const u = user(a.aide)!;
      return { id: a.id, aide_id: a.aide, position: a.position, distance_mi: a.distance_mi, status: a.status, channel: 'app', started_at: a.started_at, ended_at: a.ended_at, first_name: u.first_name, last_name: u.last_name, has_photo: !!photos[u.id] };
    }) };
}
const pushCampaign = (c: DCampaign) => { for (const ad of admins()) emit(ad.id, 'campaign', campaignView(c)); changed(); };
function startCampaign(s: DShift, exclude: number[]) {
  const c: DCampaign = { id: nextId(), shift: s.id, status: 'active', created_at: now(), ended_at: null };
  campaigns.push(c);
  rank(s, RADIUS, exclude).filter((x) => !x.conflict).forEach((x, i) => attempts.push({ id: nextId(), campaign: c.id, aide: x.u.id, position: i + 1, distance_mi: x.d, status: 'queued', started_at: null, ended_at: null }));
  advance(c);
  return c.id;
}
function advance(c: DCampaign) {
  if (c.status !== 'active') return;
  const s = db.shifts.find((x) => x.id === c.shift)!;
  if (s.status !== 'open') { c.status = s.status === 'scheduled' ? 'filled' : 'stopped'; c.ended_at = now(); return pushCampaign(c); }
  const next = attempts.filter((a) => a.campaign === c.id && a.status === 'queued').sort((a, b) => a.position - b.position)
    .find((a) => { if (conflict(a.aide, s)) { a.status = 'skipped'; a.ended_at = now(); return false; } return true; });
  if (!next) {
    c.status = 'exhausted'; c.ended_at = now();
    const cl = user(s.client)!;
    for (const ad of admins()) notify(ad.id, { kind: 'unfilled', title: 'Call-out finished without a taker', body: `${cl.first_name} ${cl.last_name} · ${when(s)}. Assign someone manually.`, link: `/schedule?shift=${s.id}` });
    return pushCampaign(c);
  }
  next.status = 'ringing'; next.started_at = now();
  const aide = user(next.aide)!;
  ring(next);
  timers.set(next.id, window.setTimeout(() => finish(next.id, 'no_answer'), RING_SECONDS * 1000));
  // Aides other than the person using the demo answer on their own after a few seconds.
  if (me?.id !== aide.id) {
    // Demo script: in each call-out the first aide declines, so you can watch the ladder move on.
    const accept = attempts.some((x) => x.campaign === c.id && ['declined', 'no_answer'].includes(x.status));
    window.setTimeout(() => { const a = attempts.find((x) => x.id === next.id); if (a?.status === 'ringing' && me?.id !== aide.id) { try { respond(next.id, aide.id, accept, true); } catch { /* shift changed */ } } }, 4000 + Math.random() * 2500);
  }
  pushCampaign(c);
}
/** Show the "Can you cover a shift?" prompt to the aide being called, if they are the one using the demo. */
function ring(a: DAttempt) {
  const s = db.shifts.find((x) => x.id === campaigns.find((c) => c.id === a.campaign)!.shift)!, cl = user(s.client)!;
  const left = Math.max(1, Math.round(RING_SECONDS - (Date.now() - +new Date(a.started_at!)) / 1000));
  emit(a.aide, 'incoming_call', { attemptId: a.id, ringSeconds: left, shift: { id: s.id, start_at: s.start_at, end_at: s.end_at, care_type: s.care_type, client_label: `${cl.first_name} ${cl.last_name[0]}.`, city: cl.city, distance_mi: a.distance_mi } });
}
function finish(attemptId: number, status: string) {
  const a = attempts.find((x) => x.id === attemptId);
  if (!a || a.status !== 'ringing') return;
  clearTimeout(timers.get(attemptId)); timers.delete(attemptId);
  a.status = status; a.ended_at = now();
  emit(a.aide, 'call_ended', { attemptId, status });
  const c = campaigns.find((x) => x.id === a.campaign)!;
  if (status !== 'accepted') advance(c); else pushCampaign(c);
}
function respond(attemptId: number, aideId: number, accept: boolean, _simulated = false) {
  const a = attempts.find((x) => x.id === attemptId);
  if (!a || a.aide !== aideId) throw err(404, 'This call is no longer active.');
  if (a.status !== 'ringing') throw err(409, 'This call has already ended.');
  if (!accept) { finish(attemptId, 'declined'); return { accepted: false }; }
  const c = campaigns.find((x) => x.id === a.campaign)!;
  // Record the acceptance first, so stopping the other calls doesn't overwrite it.
  clearTimeout(timers.get(attemptId)); timers.delete(attemptId);
  a.status = 'accepted'; a.ended_at = now();
  try { assign(c.shift, aideId, 'call-out'); }
  catch (e) { a.status = 'declined'; advance(c); throw e; }
  emit(aideId, 'call_ended', { attemptId, status: 'accepted' });
  c.status = 'filled'; c.ended_at = now();
  pushCampaign(c);
  return { accepted: true, shiftId: c.shift };
}
function stopCampaigns(shiftId: number, filledBy: number | null = null) {
  for (const c of campaigns.filter((x) => x.shift === shiftId && x.status === 'active')) {
    c.status = filledBy ? 'filled' : 'stopped'; c.ended_at = now();
    for (const a of attempts.filter((x) => x.campaign === c.id && ['ringing', 'queued'].includes(x.status))) {
      clearTimeout(timers.get(a.id)); a.status = 'skipped'; a.ended_at = now(); emit(a.aide, 'call_ended', { attemptId: a.id, status: 'skipped' });
    }
    pushCampaign(c);
  }
}

// ---------- router ----------
type Handler = (p: Record<string, string>, body: any, q: URLSearchParams) => unknown;
const routes: [string, RegExp, string[], Handler, boolean][] = [];
function route(method: string, pattern: string, fn: Handler, auth = true) {
  const keys: string[] = [];
  const rx = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push([method, rx, keys, fn, auth]);
}
const need = (...roles: string[]) => { if (!roles.includes(me!.role)) { audit('access.denied', null, null, 'denied'); throw err(403, 'You do not have access to this.'); } };

export async function handle(method: string, fullPath: string, body: any) {
  await new Promise((r) => setTimeout(r, 120)); // feel like a network call
  const [path, qs] = fullPath.split('?');
  for (const [m, rx, keys, fn, auth] of routes) {
    if (m !== method) continue;
    const match = rx.exec(path!); if (!match) continue;
    if (auth && !me) throw err(401, 'Sign in to continue.');
    const params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(match[i + 1]!)]));
    return structuredClone(await fn(params, body, new URLSearchParams(qs ?? '')));
  }
  throw err(404, 'Not found');
}

// auth
route('POST', '/auth/login', (_p, b) => {
  const u = db.users.find((x) => x.email === String(b?.email ?? '').trim().toLowerCase());
  if (!u || u.status !== 'active' || u.password !== b?.password) { audit('auth.login', null, null, 'failure'); throw err(401, 'That email and password do not match our records.'); }
  me = u; u.last_login_at = now(); audit('auth.login');
  // If this aide is being called right now, ring them once the app has loaded.
  const ringing = attempts.find((a) => a.aide === u.id && a.status === 'ringing');
  if (ringing) setTimeout(() => ring(ringing), 1500);
  return { ok: true, csrf: 'demo' };
}, false);
route('GET', '/auth/me', () => {
  if (!me) throw err(401, 'Not signed in', { mfaPending: false });
  return { user: { id: me.id, role: me.role, email: me.email, first_name: me.first_name, last_name: me.last_name, preferred_language: me.preferred_language, has_photo: !!photos[me.id], city: me.city, mfa_enabled: false, must_change_password: !!me.must_change_password,
      sms_consent: me.sms_consent ?? null, sms_consent_at: me.sms_consent_at ?? null },
    agency: { id: 1, name: import.meta.env.VITE_DEMO_AGENCY || 'Brightwater Home Care (demo)', phone: '(215) 555-0140' }, csrf: 'demo', idleMinutes: 15, radiusMiles: RADIUS, requireMfa: false };
}, false);
route('POST', '/auth/logout', () => { if (me) audit('auth.logout'); me = null; return { ok: true }; }, false);
route('GET', '/auth/demo', () => ({ password: DEMO_PASSWORD, accounts: [
  { role: 'Agency admin', email: 'admin@brightwater.care', name: 'Dana Whitfield' },
  { role: 'Aide', email: 'maria.lopez@brightwater.care', name: 'Maria Lopez' },
  { role: 'Aide', email: 'lin.chen@brightwater.care', name: 'Lin Chen' },
  { role: 'Client', email: 'walter.green@example.com', name: 'Walter Green' },
] }), false);
route('POST', '/auth/password', (_p, b) => {
  if (b?.current !== me!.password) throw err(400, 'Your current password is incorrect.');
  const problems = passwordProblems(b?.next ?? '');
  if (problems.length) throw err(400, `New password needs ${problems.join(', ')}.`);
  me!.password = b.next; me!.must_change_password = false; audit('auth.password_changed');
  return { ok: true };
});
route('POST', '/auth/sms-consent', (_p, b) => {
  me!.sms_consent = b?.consent ? 'granted' : 'declined'; me!.sms_consent_at = now();
  audit(b?.consent ? 'sms.consent_granted' : 'sms.consent_declined', 'user', me!.id);
  return { ok: true, sms_consent: me!.sms_consent, sms_consent_at: me!.sms_consent_at };
});
for (const p of ['/auth/mfa/setup', '/auth/mfa/enable', '/auth/mfa/disable']) route('POST', p, () => { throw err(400, 'Two-step verification is available in the full version, not in this demo.'); });

// translation (needs a provider on the real server)
route('GET', '/translate/languages', () => ({ languages: LANGUAGES, enabled: false }));
route('POST', '/translate', () => { throw err(503, 'Translation uses Google, DeepL or LibreTranslate in the full version. It is not connected in this demo.'); });

// notifications
route('GET', '/notifications', () => { const mine = notes.filter((n) => n.user === me!.id); return { items: mine.slice(0, 50), unread: mine.filter((n) => !n.read_at).length }; });
route('POST', '/notifications/read', (_p, b) => { for (const n of notes) if (n.user === me!.id && !n.read_at && (!b?.id || n.id === Number(b.id))) n.read_at = now(); return { ok: true }; });

// people
route('GET', '/users/meta', () => ({ phiFields: PHI_FIELDS, selfEditable: SELF_EDITABLE_FIELDS, languages: LANGUAGE_CODES }));
route('GET', '/users', (_p, _b, q) => {
  const role = q.get('role');
  let list = db.users.filter((u) => u.status !== 'deleted' && (!role || u.role === role));
  if (me!.role !== 'admin') {
    list = list.filter((u) => u.status === 'active' && (u.role === 'admin' || (me!.role === 'aide' ? u.role === 'client' && linked(me!.id, u.id) : u.role === 'aide' && linked(u.id, me!.id))));
    return list.map((u) => presentUser(u, 'basic'));
  }
  const t = now();
  return list.sort((a, b) => a.last_name.localeCompare(b.last_name)).map((u) => ({ ...presentUser(u, 'basic'), email: u.email, city: u.city, zip: u.zip, last_login_at: u.last_login_at ?? null, locked: false, phone: u.phi.phone ?? '',
    upcoming: db.shifts.filter((s) => s.start_at > t && ((s.aide === u.id && s.status === 'scheduled') || (s.client === u.id && ['scheduled', 'open'].includes(s.status)))).length }));
});
route('GET', '/users/:id', (p) => {
  const u = user(Number(p.id));
  if (!u || (u.status === 'deleted' && me!.role !== 'admin')) throw err(404, 'Person not found.');
  const lvl = accessLevel(me!, u); audit('phi.view', 'user', u.id);
  return presentUser(u, lvl);
});
route('POST', '/users', (_p, b) => {
  need('admin');
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err(400, 'Enter a valid email address.');
  if (!b.first_name?.trim() || !b.last_name?.trim()) throw err(400, 'First and last name are required.');
  if (db.users.some((u) => u.email === email)) throw err(409, 'An account with this email already exists.');
  const temp = `Maple-${Math.random().toString(36).slice(2, 8)}-42!`;
  const lat = b.lat === '' || b.lat == null ? null : Number(b.lat), lng = b.lng === '' || b.lng == null ? null : Number(b.lng);
  const u: DUser = { id: nextId(), role: b.role, email, password: temp, first_name: b.first_name.trim(), last_name: b.last_name.trim(), preferred_language: b.preferred_language ?? 'en',
    city: b.city ?? '', zip: b.zip ?? '', lat, lng, phi: { ...(b.phi ?? {}) }, status: 'active', must_change_password: true, created_at: now() };
  db.users.push(u); audit('user.create', 'user', u.id);
  return { id: u.id, tempPassword: temp, located: lat != null };
});
route('PUT', '/users/:id', (p, b) => {
  const u = user(Number(p.id)); const isAdmin = me!.role === 'admin', self = u?.id === me!.id;
  if (!u || (!isAdmin && !self)) throw err(404, 'Person not found.');
  for (const [k, v] of Object.entries(b.phi ?? {})) if (isAdmin || (SELF_EDITABLE_FIELDS as readonly string[]).includes(k)) u.phi[k] = String(v);
  if (b.preferred_language) u.preferred_language = b.preferred_language;
  if (isAdmin) {
    for (const k of ['first_name', 'last_name', 'city', 'zip'] as const) if (b[k] !== undefined) (u as any)[k] = b[k];
    if (b.email) u.email = String(b.email).toLowerCase();
    if (b.lat !== undefined && b.lat !== '') { u.lat = Number(b.lat); u.lng = Number(b.lng); }
  }
  audit('phi.update', 'user', u.id);
  return presentUser(u, 'full');
});
route('POST', '/users/:id/status', (p, b) => {
  need('admin'); const u = user(Number(p.id))!;
  if (u.id === me!.id) throw err(400, 'You cannot change your own account status.');
  if (b.action === 'disable') u.status = 'disabled'; else if (b.action === 'enable') u.status = 'active';
  audit(`user.${b.action}`, 'user', u.id); return { ok: true };
});
route('POST', '/users/:id/reset-password', (p) => { need('admin'); const u = user(Number(p.id))!; const t = `Cedar-${Math.random().toString(36).slice(2, 8)}-17!`; u.password = t; u.must_change_password = true; audit('user.password_reset', 'user', u.id); return { tempPassword: t }; });
route('DELETE', '/users/:id', (p) => {
  need('admin'); const u = user(Number(p.id))!;
  if (u.id === me!.id) throw err(400, 'You cannot delete your own account.');
  u.status = 'deleted'; u.email = `deleted-${u.id}@removed.invalid`;
  const t = now(); let released = 0;
  for (const s of db.shifts) {
    if (u.role === 'aide' && s.aide === u.id && s.status === 'scheduled' && s.start_at > t) { s.aide = null; s.status = 'open'; event(s.id, 'released'); broadcast(s, 'new'); released++; }
    if (u.role === 'client' && s.client === u.id && ['open', 'scheduled', 'requested'].includes(s.status) && s.start_at > t) { s.status = 'cancelled'; s.cancel_reason = 'Client account deleted'; }
  }
  audit('user.delete', 'user', u.id); changed();
  return { ok: true, releasedShifts: released };
});
route('POST', '/users/:id/photo', async (p, form: FormData) => {
  const u = user(Number(p.id));
  if (!u || (me!.role !== 'admin' && me!.id !== u.id)) throw err(404, 'Person not found.');
  const file = form?.get('photo') as File | null;
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw err(400, 'Upload a JPG, PNG, or WebP image.');
  if (file.size > 5 * 1024 * 1024) throw err(413, 'That file is too large (photos up to 5 MB).');
  photos[u.id] = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(file); });
  audit('user.photo_upload', 'user', u.id); return { ok: true };
});

// shifts
route('GET', '/shifts/meta', () => ({ careTypes: CARE_TYPES, radiusMiles: RADIUS, ringSeconds: RING_SECONDS, twilio: false }));
route('GET', '/shifts', (_p, _b, q) => {
  const from = q.get('from') ?? new Date(Date.now() - 7 * 864e5).toISOString(), to = q.get('to') ?? new Date(Date.now() + 28 * 864e5).toISOString();
  return db.shifts.filter((s) => s.end_at > from && s.start_at < to
    && (me!.role !== 'aide' || s.aide === me!.id) && (me!.role !== 'client' || s.client === me!.id)
    && (!q.get('aideId') || s.aide === Number(q.get('aideId'))) && (!q.get('clientId') || s.client === Number(q.get('clientId')))
    && (q.get('hideCancelled') !== '1' || !['cancelled', 'declined'].includes(s.status)))
    .sort((a, b) => a.start_at.localeCompare(b.start_at)).map((s) => presentShift(s, me!));
});
route('GET', '/shifts/open', () => {
  let list = db.shifts.filter((s) => s.status === 'open' && s.start_at > now()).sort((a, b) => a.start_at.localeCompare(b.start_at)).map((s) => presentShift(s, me!));
  if (me!.role === 'aide') list = list.filter((s) => s.distance_mi != null && s.distance_mi <= RADIUS).map((s) => ({ ...s, conflict: conflict(me!.id, s) }));
  if (me!.role === 'client') list = list.filter((s) => s.client.id === me!.id);
  return list;
});
route('GET', '/shifts/requests', () => { need('admin'); return db.shifts.filter((s) => s.status === 'requested').map((s) => presentShift(s, me!)); });
route('GET', '/shifts/campaigns/active', () => {
  need('admin');
  const cutoff = new Date(Date.now() - 6 * 3600e3).toISOString();
  return campaigns.filter((c) => c.status === 'active' || (c.ended_at ?? '') > cutoff).slice(-10).reverse()
    .map((c) => ({ ...campaignView(c), shift: presentShift(db.shifts.find((s) => s.id === c.shift)!, me!) }));
});
const getShift = (id: string) => {
  const s = db.shifts.find((x) => x.id === Number(id));
  const visible = s && (me!.role === 'admin' || s.client === me!.id || s.aide === me!.id || (me!.role === 'aide' && s.status === 'open' && (miles(user(s.client), me!) ?? 99) <= RADIUS));
  if (!visible) throw err(404, 'Shift not found.');
  return s!;
};
route('GET', '/shifts/:id', (p) => {
  const s = getShift(p.id!), out: any = presentShift(s, me!);
  if (me!.role === 'admin') {
    out.events = events.filter((e) => e.shift === s.id).reverse().map((e) => { const a = user(e.actor); return { kind: e.kind, detail: e.detail, created_at: e.created_at, first_name: a?.first_name ?? null, last_name: a?.last_name ?? null }; });
    const c = campaigns.filter((x) => x.shift === s.id).at(-1);
    out.campaign = c ? campaignView(c) : null;
    out.candidates = rank(s, Infinity, s.aide ? [s.aide] : []).slice(0, 25).map(({ u, d, conflict: busy }) => ({ id: u.id, first_name: u.first_name, last_name: u.last_name, has_photo: !!photos[u.id], city: u.city, distance_mi: d, conflict: busy }));
  }
  audit('phi.view', 'shift', s.id);
  return out;
});
route('POST', '/shifts', (_p, b) => {
  const start = new Date(b.start_at), end = new Date(b.end_at);
  if (isNaN(+start) || isNaN(+end)) throw err(400, 'Enter a valid start and end time.');
  if (end <= start) throw err(400, 'The end time must be after the start time.');
  if (me!.role === 'client') {
    if (start < new Date()) throw err(400, 'Choose a time in the future.');
    const s: DShift = { id: nextId(), client: me!.id, aide: null, start_at: start.toISOString(), end_at: end.toISOString(), status: 'requested', care_type: b.care_type, notes: b.notes };
    db.shifts.push(s); event(s.id, 'requested');
    for (const a of admins()) notify(a.id, { kind: 'request', title: `${me!.first_name} ${me!.last_name} requested a visit`, body: `${s.care_type} · ${when(s)}`, link: '/today' });
    audit('shift.request', 'shift', s.id); changed();
    return { ids: [s.id] };
  }
  need('admin');
  if (!user(Number(b.client_id))) throw err(400, 'Choose a client.');
  const ids: number[] = [], conflicts: string[] = [];
  for (let w = 0; w < Number(b.repeat_weeks || 1); w++) {
    const s: DShift = { id: nextId(), client: Number(b.client_id), aide: null, start_at: new Date(+start + w * 7 * 864e5).toISOString(), end_at: new Date(+end + w * 7 * 864e5).toISOString(), status: 'open', care_type: b.care_type, notes: b.notes };
    db.shifts.push(s); ids.push(s.id); event(s.id, 'created');
    if (b.aide_id) { try { assign(s.id, Number(b.aide_id)); continue; } catch { conflicts.push(s.start_at); } }
    broadcast(s, 'new');
  }
  audit('shift.create', 'shift', ids.join(',')); changed();
  return { ids, conflicts };
});
route('PUT', '/shifts/:id', (p, b) => {
  need('admin'); const s = getShift(p.id!);
  const next = { ...s, start_at: b.start_at ?? s.start_at, end_at: b.end_at ?? s.end_at };
  if (s.aide && conflict(s.aide, next)) throw err(409, `${user(s.aide)!.first_name} already has a shift at that time.`);
  Object.assign(s, { start_at: next.start_at, end_at: next.end_at, care_type: b.care_type ?? s.care_type, notes: b.notes ?? s.notes });
  event(s.id, 'edited');
  for (const id of [s.client, s.aide]) if (id) notify(id, { kind: 'changed', title: 'A visit time changed', body: when(s), link: `/schedule?shift=${s.id}` });
  changed(); return { ok: true };
});
route('POST', '/shifts/:id/approve', (p, b) => {
  need('admin'); const s = getShift(p.id!);
  if (s.status !== 'requested') throw err(409, 'This request was already handled.');
  s.status = 'open'; event(s.id, 'approved');
  notify(s.client, { kind: 'approved', title: 'Your care request was approved', body: `${when(s)}. We're matching a caregiver now.`, link: '/schedule' });
  if (b?.aide_id) assign(s.id, Number(b.aide_id)); else broadcast(s, 'new');
  changed(); return { ok: true };
});
route('POST', '/shifts/:id/decline', (p, b) => {
  need('admin'); const s = getShift(p.id!);
  if (s.status !== 'requested') throw err(409, 'This request was already handled.');
  s.status = 'declined'; s.cancel_reason = b?.reason ?? ''; event(s.id, 'declined', { reason: b?.reason });
  notify(s.client, { kind: 'declined', title: "Your care request couldn't be scheduled", body: b?.reason || 'Contact the agency for other times.', link: '/schedule' });
  changed(); return { ok: true };
});
route('POST', '/shifts/:id/assign', (p, b) => { need('admin'); assign(getShift(p.id!).id, Number(b.aide_id)); audit('shift.assign', 'shift', p.id); return { ok: true }; });
route('POST', '/shifts/:id/unassign', (p) => {
  need('admin'); const s = getShift(p.id!);
  if (s.status !== 'scheduled' || !s.aide) throw err(409, 'This shift has no caregiver to remove.');
  const prev = s.aide; s.aide = null; s.status = 'open'; event(s.id, 'unassigned', { aide: prev });
  notify(prev, { kind: 'unassigned', title: 'You were taken off a shift', body: when(s), link: '/schedule' });
  const n = broadcast(s, 'new', [prev]); changed();
  return { ok: true, notified: n };
});
route('POST', '/shifts/:id/callout', (p) => {
  need('admin'); const s = getShift(p.id!);
  if (s.status !== 'open') throw err(409, 'Only open shifts can be called out.');
  if (campaigns.some((c) => c.shift === s.id && c.status === 'active')) throw err(409, 'Calls are already going out for this shift.');
  return { campaignId: startCampaign(s, []) };
});
route('POST', '/shifts/:id/stop-calls', (p) => { need('admin'); stopCampaigns(getShift(p.id!).id); return { ok: true }; });
route('POST', '/shifts/:id/cancel', (p, b) => {
  const s = getShift(p.id!), reason = b?.reason ?? '';
  if (!['open', 'scheduled', 'requested'].includes(s.status)) throw err(409, 'This shift is already cancelled or finished.');
  const c = user(s.client)!;
  if (me!.role === 'aide') {
    if (s.aide !== me!.id) throw err(403, 'You can only call off your own shifts.');
    s.aide = null; s.status = 'open'; event(s.id, 'calloff', { reason });
    notify(c.id, { kind: 'calloff', title: 'Your caregiver can no longer make it', body: `${when(s)}. We're finding a replacement now.`, link: '/schedule' });
    for (const a of admins()) notify(a.id, { kind: 'calloff', title: `${me!.first_name} ${me!.last_name} called off`, body: `${c.first_name} ${c.last_name} · ${when(s)}${reason ? ` · “${reason}”` : ''}. Calling nearby aides now.`, link: `/schedule?shift=${s.id}` });
    const notified = broadcast(s, 'calloff', [me!.id]);
    const campaignId = startCampaign(s, [me!.id]);
    audit('shift.calloff', 'shift', s.id); changed();
    return { ok: true, notified, campaignId };
  }
  if (me!.role === 'client' && s.client !== me!.id) throw err(403, 'You can only cancel your own visits.');
  s.status = 'cancelled'; s.cancel_reason = reason; event(s.id, 'cancelled', { reason });
  stopCampaigns(s.id);
  const who = me!.role === 'client' ? `${me!.first_name} ${me!.last_name}` : 'The agency';
  if (s.aide) notify(s.aide, { kind: 'cancelled', title: `${who} cancelled a visit`, body: `${c.first_name} ${c.last_name[0]}. · ${when(s)}`, link: '/schedule' });
  if (me!.role === 'admin') notify(c.id, { kind: 'cancelled', title: 'A care visit was cancelled', body: when(s), link: '/schedule' });
  else for (const a of admins()) notify(a.id, { kind: 'cancelled', title: `${who} cancelled a visit`, body: when(s), link: `/schedule?shift=${s.id}` });
  audit('shift.cancel', 'shift', s.id); changed();
  return { ok: true };
});
route('POST', '/shifts/:id/claim', (p) => { need('aide'); assign(getShift(p.id!).id, me!.id, 'open-shift board'); audit('shift.claim', 'shift', p.id); return { ok: true }; });
route('POST', '/shifts/calls/:attemptId/respond', (p, b) => { need('aide'); return respond(Number(p.attemptId), me!.id, !!b?.accept); });

// mailbox
function canWrite(to: DUser) {
  if (to.id === me!.id || to.status !== 'active') return false;
  if (me!.role === 'admin' || to.role === 'admin') return true;
  return me!.role === 'aide' ? to.role === 'client' && linked(me!.id, to.id) : to.role === 'aide' && linked(to.id, me!.id);
}
const pm = (m: DMsg) => {
  const s = user(m.sender)!, r = user(m.recipient)!;
  const p = (u: DUser) => ({ id: u.id, first_name: u.first_name, last_name: u.last_name, role: u.role, has_photo: !!photos[u.id] });
  return { id: m.id, parent_id: m.parent, created_at: m.created, read_at: m.read, lang: m.lang, subject: m.subject, body: m.body, sender: p(s), recipient: p(r), mine: m.sender === me!.id };
};
route('GET', '/messages/recipients', () => db.users.filter(canWrite).map((u) => ({ id: u.id, role: u.role, first_name: u.first_name, last_name: u.last_name, has_photo: !!photos[u.id], preferred_language: u.preferred_language })));
route('GET', '/messages/unread-count', () => ({ count: messages.filter((m) => m.recipient === me!.id && !m.read && !m.rDel).length }));
route('GET', '/messages', (_p, _b, q) => {
  const sent = q.get('box') === 'sent';
  return messages.filter((m) => (sent ? m.sender === me!.id && !m.sDel : m.recipient === me!.id && !m.rDel)).sort((a, b) => b.id - a.id)
    .map((m) => { const { body, ...v } = pm(m); return { ...v, preview: body.slice(0, 140) }; });
});
route('GET', '/messages/:id', (p) => {
  const m = messages.find((x) => x.id === Number(p.id) && ((x.sender === me!.id && !x.sDel) || (x.recipient === me!.id && !x.rDel)));
  if (!m) throw err(404, 'Message not found.');
  if (m.recipient === me!.id && !m.read) m.read = now();
  let root = m; while (root.parent) { const par = messages.find((x) => x.id === root.parent); if (!par) break; root = par; }
  const thread: DMsg[] = [];
  const walk = (x: DMsg) => { if (x.sender === me!.id || x.recipient === me!.id) thread.push(x); for (const c of messages.filter((y) => y.parent === x.id).sort((a, b) => a.id - b.id)) walk(c); };
  walk(root); audit('message.read', 'message', m.id);
  return { message: pm(m), thread: thread.map(pm) };
});
route('POST', '/messages', (_p, b) => {
  const to = user(Number(b.recipient_id));
  if (!to || !canWrite(to)) throw err(400, 'Choose someone you can message.');
  if (!String(b.body ?? '').trim()) throw err(400, 'Write a message before sending.');
  const parent = b.parent_id ? messages.find((x) => x.id === Number(b.parent_id)) : null;
  const m: DMsg = { id: nextId(), sender: me!.id, recipient: to.id, parent: parent?.id ?? null, subject: b.subject || (parent ? `Re: ${parent.subject.replace(/^Re: /, '')}` : '(No subject)'),
    body: String(b.body).trim(), lang: me!.preferred_language, created: now(), read: null, sDel: false, rDel: false };
  messages.push(m);
  notify(to.id, { kind: 'message', title: `New message from ${me!.first_name} ${me!.last_name}`, body: 'Open your mailbox to read it.', link: `/mailbox?m=${m.id}` });
  audit('message.send', 'message', m.id);
  return { id: m.id };
});
route('DELETE', '/messages/:id', (p) => {
  const m = messages.find((x) => x.id === Number(p.id));
  if (!m) throw err(404, 'Message not found.');
  if (m.sender === me!.id) m.sDel = true; if (m.recipient === me!.id) m.rDel = true;
  return { ok: true };
});

// admin
route('GET', '/dashboard', () => {
  need('admin');
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); const d1 = new Date(+d0 + 864e5), w1 = new Date(+d0 + 7 * 864e5), t = now();
  const inRange = (s: DShift, a: Date, b: Date) => s.start_at >= a.toISOString() && s.start_at < b.toISOString();
  return {
    today: db.shifts.filter((s) => ['scheduled', 'open', 'completed'].includes(s.status) && inRange(s, d0, d1)).length,
    openWeek: db.shifts.filter((s) => s.status === 'open' && s.start_at > t && s.start_at < w1.toISOString()).length,
    requests: db.shifts.filter((s) => s.status === 'requested').length,
    callingNow: campaigns.filter((c) => c.status === 'active').length,
    hoursWeek: Math.round(db.shifts.filter((s) => s.status === 'scheduled' && inRange(s, d0, w1)).reduce((h, s) => h + (+new Date(s.end_at) - +new Date(s.start_at)) / 36e5, 0)),
  };
});
route('GET', '/audit', (_p, _b, q) => {
  need('admin'); audit('audit.view');
  const f = q.get('action') ?? '';
  const items = auditLog.filter((r) => !f || r.action.includes(f) || r.outcome.includes(f)).slice(0, 200).map((r) => {
    const u = user(r.user); return { ...r, first_name: u?.first_name ?? null, last_name: u?.last_name ?? null };
  });
  return { items, chain: { ok: true, entries: auditLog.length } };
});
