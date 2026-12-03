// In-app notifications (stored + pushed live) and outbound SMS via the job queue.
import { db, schema } from '../db/index.js';
import { publish } from '../realtime/bus.js';
import { outboundQueue } from './queues.js';

export async function notify(userId: number, n: { kind: string; title: string; body?: string | null; link?: string | null }) {
  const [row] = await db.insert(schema.notifications).values({ userId, kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null })
    .returning({ id: schema.notifications.id });
  publish(userId, 'notification', { id: row!.id, kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null });
}

export async function queueSms(userId: number, text: string) {
  await outboundQueue.add('sms', { kind: 'sms', userId, text });
}
