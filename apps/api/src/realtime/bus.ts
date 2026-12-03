// Live events: any process publishes to Redis; each API instance forwards to its own SSE connections.
import type { Response } from 'express';
import type { LiveEvent } from '@hearth/shared';
import { redis, createRedis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

const CHANNEL = 'hearth:user:';

export function publish<T extends LiveEvent['type']>(userId: number, type: T, data: Extract<LiveEvent, { type: T }>['data']) {
  redis.publish(`${CHANNEL}${userId}`, JSON.stringify({ type, data })).catch((err) => logger.warn({ err }, 'publish failed'));
}

const streams = new Map<number, Set<Response>>();
let subscribed = false;
export function startSubscriber() {
  if (subscribed) return; subscribed = true;
  const sub = createRedis();
  sub.psubscribe(`${CHANNEL}*`).catch((err) => logger.error({ err }, 'redis subscribe failed'));
  sub.on('pmessage', (_p, channel, message) => {
    const userId = Number(channel.slice(CHANNEL.length));
    const { type, data } = JSON.parse(message);
    for (const res of streams.get(userId) ?? []) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  });
}

export function addStream(userId: number, res: Response) {
  if (!streams.has(userId)) streams.set(userId, new Set());
  streams.get(userId)!.add(res);
  return () => streams.get(userId)?.delete(res);
}
