// BullMQ queues. Delayed jobs live in Redis, so call-out timers survive restarts and scale across instances.
import { Queue } from 'bullmq';
import { redis } from '../lib/redis.js';

export const DISPATCH_QUEUE = 'dispatch';
export const OUTBOUND_QUEUE = 'outbound';

export type DispatchJob = { kind: 'call-timeout'; attemptId: number };
export type OutboundJob =
  | { kind: 'sms'; userId: number; text: string }
  | { kind: 'voice'; userId: number; attemptId: number; ringSeconds: number };

export const dispatchQueue = new Queue<DispatchJob>(DISPATCH_QUEUE, { connection: redis, defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 5000 } });
export const outboundQueue = new Queue<OutboundJob>(OUTBOUND_QUEUE, {
  connection: redis,
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 1000, removeOnFail: 5000 },
});

export const timeoutJobId = (attemptId: number) => `timeout-${attemptId}`;
export async function cancelTimeout(attemptId: number) {
  const job = await dispatchQueue.getJob(timeoutJobId(attemptId));
  await job?.remove().catch(() => {});
}
