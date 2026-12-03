// Rate limits backed by Redis so they hold across every API instance.
import rateLimit from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { redis } from '../lib/redis.js';
import { config } from '../config.js';

const store = (prefix: string) => config.NODE_ENV === 'test' ? undefined : new RedisStore({
  prefix: `hearth:rl:${prefix}:`,
  sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<RedisReply>,
});

export const loginLimiter = rateLimit({
  windowMs: 15 * 60e3, limit: config.NODE_ENV === 'test' ? 10_000 : 20, standardHeaders: 'draft-7', legacyHeaders: false, store: store('login'),
  message: { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' },
});
export const apiLimiter = rateLimit({ windowMs: 60e3, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, store: store('api') });
