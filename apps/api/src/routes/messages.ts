// Secure in-app mailbox. Subjects and bodies are encrypted at rest; alerts never include message text.
import { Router } from 'express';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { sendMessageSchema } from '@hearth/shared';
import { db, schema } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { httpError } from '../lib/errors.js';
import { parse, idParam } from '../middleware/validate.js';
import { requireAuth } from '../middleware/session.js';
import { publish } from '../realtime/bus.js';
import { notify } from '../services/notify.js';
import type { SessionUser } from '../types/express.js';

const { users, messages, shifts } = schema;
export const router = Router();
router.use(requireAuth);

/** Who the current user may write to: staff → anyone in the agency; aides/clients → staff + their care team. */
async function allowedRecipients(me: SessionUser) {
  const cols = { id: users.id, role: users.role, first_name: users.firstName, last_name: users.lastName, photo: users.photoFile, preferred_language: users.preferredLanguage };
  const base = and(eq(users.agencyId, me.agencyId), eq(users.status, 'active'), ne(users.id, me.id));
  if (me.role === 'admin') return db.select(cols).from(users).where(base).orderBy(asc(users.role), asc(users.lastName));
  const mine = me.role === 'aide' ? shifts.aideId : shifts.clientId, theirs = me.role === 'aide' ? shifts.clientId : shifts.aideId;
  const team = db.selectDistinct({ id: theirs }).from(shifts).where(and(eq(mine, me.id), inArray(shifts.status, ['scheduled', 'completed']), sql`${shifts.endAt} > now() - interval '30 days'`));
  return db.select(cols).from(users).where(and(base, sql`(${users.role} = 'admin' or ${users.id} in (${team}))`)).orderBy(asc(users.role), asc(users.lastName));
}

const sender = alias(users, 'sender'), recipient = alias(users, 'recipient');
const sel = () => db.select({ m: messages, s: sender, r: recipient }).from(messages)
  .innerJoin(sender, eq(sender.id, messages.senderId)).innerJoin(recipient, eq(recipient.id, messages.recipientId));
type Row = Awaited<ReturnType<ReturnType<typeof sel>['execute']>>[number];
const person = (u: Row['s']) => ({ id: u.id, first_name: u.firstName, last_name: u.lastName, role: u.role, has_photo: !!u.photoFile });
const view = ({ m, s, r }: Row, me: SessionUser) => ({
  id: m.id, parent_id: m.parentId, created_at: m.createdAt, read_at: m.readAt, lang: m.lang,
  subject: decrypt(m.subjectEnc) ?? '', body: decrypt(m.bodyEnc) ?? '', sender: person(s), recipient: person(r), mine: m.senderId === me.id,
});

router.get('/recipients', async (req, res) => {
  res.json((await allowedRecipients(req.user!)).map(({ photo, ...u }) => ({ ...u, has_photo: !!photo })));
});

router.get('/', async (req, res) => {
  const me = req.user!, box = req.query.box === 'sent' ? 'sent' : 'inbox';
  const where = box === 'sent' ? and(eq(messages.senderId, me.id), eq(messages.senderDeleted, false)) : and(eq(messages.recipientId, me.id), eq(messages.recipientDeleted, false));
  const rows = await sel().where(where).orderBy(desc(messages.id)).limit(200);
  res.json(rows.map((r) => { const { body, ...v } = view(r, me); return { ...v, preview: body.slice(0, 140) }; }));
});

router.get('/unread-count', async (req, res) => {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(messages)
    .where(and(eq(messages.recipientId, req.user!.id), isNull(messages.readAt), eq(messages.recipientDeleted, false)));
  res.json({ count: r!.n });
});

router.get('/:id', async (req, res) => {
  const me = req.user!, id = idParam(req.params.id);
  const [row] = await sel().where(and(eq(messages.id, id), or(and(eq(messages.senderId, me.id), eq(messages.senderDeleted, false)), and(eq(messages.recipientId, me.id), eq(messages.recipientDeleted, false)))));
  if (!row) throw httpError(404, 'Message not found.');
  if (row.m.recipientId === me.id && !row.m.readAt) await db.update(messages).set({ readAt: new Date() }).where(eq(messages.id, id));
  // Whole thread: walk to the root, then collect replies this user is part of.
  let root = row;
  while (root.m.parentId) { const [p] = await sel().where(eq(messages.id, root.m.parentId)); if (!p) break; root = p; }
  const thread: ReturnType<typeof view>[] = [];
  const mineRow = (r: Row) => r.m.senderId === me.id || r.m.recipientId === me.id;
  if (mineRow(root)) thread.push(view(root, me));
  const walk = async (pid: number) => { for (const c of await sel().where(eq(messages.parentId, pid)).orderBy(asc(messages.id))) { if (mineRow(c)) thread.push(view(c, me)); await walk(c.m.id); } };
  await walk(root.m.id);
  await audit(req, 'message.read', { resource: 'message', resourceId: id });
  res.json({ message: view(row, me), thread });
});

router.post('/', async (req, res) => {
  const me = req.user!;
  const b = parse(sendMessageSchema, req.body);
  if (!(await allowedRecipients(me)).some((u) => u.id === b.recipient_id)) throw httpError(400, 'Choose someone you can message.');
  let subject = b.subject;
  if (b.parent_id) {
    const [p] = await db.select().from(messages).where(and(eq(messages.id, b.parent_id), or(eq(messages.senderId, me.id), eq(messages.recipientId, me.id))));
    if (!p) throw httpError(400, 'The message you are replying to was not found.');
    subject ||= `Re: ${(decrypt(p.subjectEnc) ?? '').replace(/^Re: /, '')}`;
  }
  const [m] = await db.insert(messages).values({
    agencyId: me.agencyId, senderId: me.id, recipientId: b.recipient_id, parentId: b.parent_id ?? null,
    subjectEnc: encrypt(subject || '(No subject)')!, bodyEnc: encrypt(b.body)!, lang: me.preferredLanguage,
  }).returning({ id: messages.id });
  await notify(b.recipient_id, { kind: 'message', title: `New message from ${me.firstName} ${me.lastName}`, body: 'Open your mailbox to read it.', link: `/mailbox?m=${m!.id}` });
  publish(b.recipient_id, 'mail', {});
  await audit(req, 'message.send', { resource: 'message', resourceId: m!.id, detail: { to: b.recipient_id } });
  res.status(201).json({ id: m!.id });
});

router.delete('/:id', async (req, res) => {
  const me = req.user!, id = idParam(req.params.id);
  const [m] = await db.select().from(messages).where(eq(messages.id, id));
  if (!m || (m.senderId !== me.id && m.recipientId !== me.id)) throw httpError(404, 'Message not found.');
  if (m.senderId === me.id) await db.update(messages).set({ senderDeleted: true }).where(eq(messages.id, id));
  if (m.recipientId === me.id) await db.update(messages).set({ recipientDeleted: true }).where(eq(messages.id, id));
  await audit(req, 'message.delete', { resource: 'message', resourceId: id });
  res.json({ ok: true });
});
