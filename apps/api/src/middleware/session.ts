// Server-side sessions in httpOnly cookies, idle + absolute timeouts, CSRF double-submit tokens, role guards.
import type { Request, Response, NextFunction } from 'express';
import { eq, getTableColumns } from 'drizzle-orm';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { randomToken, sha256, safeEqual } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import type { SessionUser } from '../types/express.js';

export const SESSION_COOKIE = config.IS_PROD ? '__Host-hearth_session' : 'hearth_session';
export const CSRF_COOKIE = config.IS_PROD ? '__Host-hearth_csrf' : 'hearth_csrf';

export function parseCookies(req: Request) {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(res: Response, name: string, value: string, { httpOnly = true, maxAge }: { httpOnly?: boolean; maxAge?: number } = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Strict'];
  if (httpOnly) bits.push('HttpOnly');
  if (config.IS_PROD) bits.push('Secure');
  if (maxAge !== undefined) bits.push(`Max-Age=${maxAge}`);
  res.append('Set-Cookie', bits.join('; '));
}

export async function createSession(req: Request, res: Response, userId: number, mfaPending = false) {
  const token = randomToken(32), csrf = randomToken(24), now = Date.now();
  await db.insert(schema.sessions).values({ tokenHash: sha256(token), userId, csrf, mfaPending, ip: req.ip ?? null, userAgent: (req.get('user-agent') ?? '').slice(0, 200), createdAt: now, lastSeen: now });
  setCookie(res, SESSION_COOKIE, token);
  setCookie(res, CSRF_COOKIE, csrf, { httpOnly: false });
  return csrf;
}
export async function destroySession(req: Request, res: Response) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, sha256(token)));
  setCookie(res, SESSION_COOKIE, '', { maxAge: 0 });
  setCookie(res, CSRF_COOKIE, '', { httpOnly: false, maxAge: 0 });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { passwordHash: _p, mfaSecretEnc: _m, phiEnc: _e, ...publicCols } = getTableColumns(schema.users);
export { publicCols };

export async function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return next();
  const hash = sha256(token);
  const [s] = await db.select().from(schema.sessions).where(eq(schema.sessions.tokenHash, hash));
  if (!s) return next();
  const now = Date.now();
  const idle = now - s.lastSeen > config.SESSION_IDLE_MINUTES * 60e3;
  const old = now - s.createdAt > config.SESSION_ABSOLUTE_HOURS * 3600e3;
  if (idle || old) {
    await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hash));
    await audit(req, 'session.expired', { userId: s.userId, detail: { reason: idle ? 'idle' : 'absolute' } });
    return next();
  }
  const [user]: SessionUser[] = await db.select(publicCols).from(schema.users).where(eq(schema.users.id, s.userId));
  if (!user || user.status !== 'active') { await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hash)); return next(); }
  // Background requests (live stream, badge polling) must not keep an idle session alive.
  if (!req.get('x-background') && req.path !== '/api/events') await db.update(schema.sessions).set({ lastSeen: now }).where(eq(schema.sessions.tokenHash, hash));
  req.sessionRow = s; req.sessionHash = hash;
  if (s.mfaPending) req.pendingUser = user; else req.user = user;
  next();
}

export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/api/telephony/') || !req.sessionRow) return next();
  if (!safeEqual(req.get('x-csrf-token') ?? '', req.sessionRow.csrf)) return res.status(403).json({ error: 'Your session token is out of date. Refresh the page and try again.' });
  next();
}

const FIRST_LOGIN_ALLOWED = [/^\/api\/auth\//, /^\/api\/translate\/languages$/, /^\/api\/notifications/, /^\/api\/events$/, /^\/api\/messages\/unread-count$/, /^\/api\/users\/meta$/];
export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  // Accounts created or reset by an admin must replace the temporary password before touching any records.
  if (req.user.mustChangePassword) {
    const path = req.originalUrl.split('?')[0]!;
    const own = path === `/api/users/${req.user.id}` || path === `/api/users/${req.user.id}/photo`;
    if (!own && !FIRST_LOGIN_ALLOWED.some((r) => r.test(path))) return res.status(403).json({ error: 'Set a new password before continuing.' });
  }
  next();
};
export const requireRole = (...roles: SessionUser['role'][]) => async (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  if (!roles.includes(req.user.role)) {
    await audit(req, 'access.denied', { outcome: 'denied', detail: { path: req.path, method: req.method } });
    return res.status(403).json({ error: 'You do not have access to this.' });
  }
  next();
};
