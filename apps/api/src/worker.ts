// Background worker: call-out ring timers, outbound SMS/voice, and a recovery sweep.
import { Worker } from 'bullmq';
import { eq } from 'drizzle-orm';
import { createRedis } from './lib/redis.js';
import { logger } from './lib/logger.js';
import { db, schema, pool } from './db/index.js';
import { DISPATCH_QUEUE, OUTBOUND_QUEUE, type DispatchJob, type OutboundJob } from './services/queues.js';
import { finishAttempt, sweepStaleAttempts } from './services/dispatch.js';
import { sendSms, placeCall } from './services/telephony.js';

export function startWorkers() {
  const dispatch = new Worker<DispatchJob>(DISPATCH_QUEUE, async (job) => {
    if (job.data.kind === 'call-timeout') await finishAttempt(job.data.attemptId, 'no_answer');
  }, { connection: createRedis(), concurrency: 20 });

  const outbound = new Worker<OutboundJob>(OUTBOUND_QUEUE, async (job) => {
    const d = job.data;
    if (d.kind === 'sms') return sendSms(d.userId, d.text);
    if (d.kind === 'voice') {
      const r = await placeCall(d.userId, d.attemptId, d.ringSeconds);
      if ('sid' in r) await db.update(schema.callAttempts).set({ providerSid: r.sid }).where(eq(schema.callAttempts.id, d.attemptId));
      return r;
    }
  }, { connection: createRedis(), concurrency: 10, limiter: { max: 50, duration: 1000 } });

  for (const w of [dispatch, outbound]) w.on('failed', (job, err) => logger.warn({ queue: w.name, jobId: job?.id, err: err.message }, 'job failed'));
  const sweep = setInterval(() => sweepStaleAttempts().catch((err) => logger.error({ err }, 'sweep failed')), 30000);
  void sweepStaleAttempts();
  return { dispatch, outbound, stop: async () => { clearInterval(sweep); await Promise.all([dispatch.close(), outbound.close()]); } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const w = startWorkers();
  logger.info('Hearth worker started');
  const shutdown = async () => { await w.stop(); await pool.end(); process.exit(0); };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}
