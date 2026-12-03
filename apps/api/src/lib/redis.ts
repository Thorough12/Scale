// Redis connections: one for commands/queues, one dedicated subscriber for live-event fan-out.
import { Redis } from 'ioredis';
import { config } from '../config.js';

const opts = { maxRetriesPerRequest: null as null, lazyConnect: false };
export const redis = new Redis(config.REDIS_URL, opts);
export const createRedis = () => new Redis(config.REDIS_URL, opts);
