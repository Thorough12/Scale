// Express application (no listen) so tests can drive it with supertest.
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { audit } from './lib/audit.js';
import { pool } from './db/index.js';
import { redis } from './lib/redis.js';
import { sessionMiddleware, csrfGuard } from './middleware/session.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { router as auth } from './routes/auth.js';
import { router as users } from './routes/users.js';
import { router as shifts } from './routes/shifts.js';
import { router as messages } from './routes/messages.js';
import { router as misc } from './routes/misc.js';
import { router as telephony } from './routes/telephony.js';
import { router as legal } from './routes/legal.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  // JSON API: deny everything except what the API needs. The web container sets the page CSP.
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], imgSrc: ["'self'"] } },
    strictTransportSecurity: config.IS_PROD ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  }));
  if (config.NODE_ENV !== 'test') app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' }, customProps: (req) => ({ userId: (req as Request).user?.id }),
    // Log only what operations needs: no headers, cookies, query strings or bodies (they can carry PHI).
    serializers: { req: (r) => ({ id: r.id, method: r.method, url: String(r.url).split('?')[0] }), res: (r) => ({ statusCode: r.statusCode }) } }));

  app.get('/api/health', async (_req, res) => {
    try { await pool.query('select 1'); await redis.ping(); res.json({ ok: true }); }
    catch { res.status(503).json({ ok: false }); }
  });

  app.use('/api/telephony', telephony); // signed by Twilio; no cookies
  app.use('/api/legal', legal); // public privacy policy and text-message terms
  app.use('/api', express.json({ limit: '200kb' }));
  app.use('/api', apiLimiter);
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }); // never cache PHI
  app.use(sessionMiddleware);
  app.use(csrfGuard);

  app.use('/api/auth', auth);
  app.use('/api/users', users);
  app.use('/api/shifts', shifts);
  app.use('/api/messages', messages);
  app.use('/api', misc);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Errors never leak internals or PHI.
  app.use(async (err: Error & { status?: number; type?: string; code?: string }, req: Request, res: Response, _next: NextFunction) => {
    const tooBig = err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE';
    const status = err instanceof HttpError ? err.status : tooBig ? 413 : err.status && err.status < 500 ? err.status : 500;
    if (status >= 500) { logger.error({ err, path: req.path }, 'request failed'); await audit(req, 'server.error', { outcome: 'error', detail: { path: req.path } }); }
    const message = tooBig ? 'That file or request is too large (photos up to 5 MB).' : status >= 500 ? 'Something went wrong on our side. Try again in a moment.' : err.message;
    res.status(status).json({ error: message });
  });
  return app;
}
