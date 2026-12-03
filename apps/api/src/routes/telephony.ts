// Twilio voice webhooks: "press 1 to accept". Every request must carry a valid Twilio signature.
import express, { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';
import { safeEqual } from '../lib/crypto.js';
import { fmtWhen, respond, finishAttempt } from '../services/dispatch.js';

export const router = Router();
router.use(express.urlencoded({ extended: false }));

function validTwilio(req: Request) {
  if (!config.TWILIO_AUTH_TOKEN) return false;
  const url = config.PUBLIC_URL + req.originalUrl;
  const body = (req.body ?? {}) as Record<string, string>;
  const data = Object.keys(body).sort().reduce((s, k) => s + k + body[k], url);
  const expected = crypto.createHmac('sha1', config.TWILIO_AUTH_TOKEN).update(data).digest('base64');
  return safeEqual(req.get('x-twilio-signature') ?? '', expected);
}
const xmlEsc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
const twiml = (res: Response, xml: string) => res.type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response>${xml}</Response>`);

async function attempt(req: Request) {
  const [a] = await db.select().from(schema.callAttempts).where(eq(schema.callAttempts.id, Number(req.params.attemptId)));
  return a;
}

router.post('/voice/:attemptId', async (req, res) => {
  if (!validTwilio(req)) return res.status(403).end();
  const a = await attempt(req);
  if (!a || a.status !== 'ringing') return twiml(res, '<Say>This shift has already been filled. Thank you.</Say><Hangup/>');
  const [c] = await db.select().from(schema.callCampaigns).where(eq(schema.callCampaigns.id, a.campaignId));
  const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, c!.shiftId));
  const [client] = await db.select({ city: schema.users.city }).from(schema.users).where(eq(schema.users.id, s!.clientId));
  const [agency] = await db.select({ name: schema.agencies.name }).from(schema.agencies).where(eq(schema.agencies.id, s!.agencyId));
  const say = `This is ${agency!.name}. A ${s!.careType} shift is open ${a.distanceMi} miles from you in ${client?.city ?? 'your area'}, ${fmtWhen(s!)}. Press 1 to accept the shift. Press 2 to decline.`;
  twiml(res, `<Gather numDigits="1" timeout="8" action="${config.PUBLIC_URL}/api/telephony/gather/${a.id}"><Say>${xmlEsc(say)}</Say></Gather><Say>No response received. Goodbye.</Say>`);
});

router.post('/gather/:attemptId', async (req, res) => {
  if (!validTwilio(req)) return res.status(403).end();
  const a = await attempt(req);
  if (!a) return twiml(res, '<Hangup/>');
  const accept = req.body?.Digits === '1';
  try {
    await respond(a.id, a.aideId, accept, 'phone');
    twiml(res, accept ? '<Say>You are confirmed for this shift. Details are in the Hearth app. Thank you.</Say>' : '<Say>Okay, we will ask someone else. Thank you.</Say>');
  } catch (e) {
    twiml(res, `<Say>${(e as { status?: number }).status === 409 ? 'Sorry, this shift was just filled.' : 'Sorry, something went wrong.'}</Say>`);
  }
});

router.post('/status/:attemptId', async (req, res) => {
  if (!validTwilio(req)) return res.status(403).end();
  const a = await attempt(req);
  // A busy or unanswered phone ends the attempt early instead of waiting for the ring timer.
  if (a?.status === 'ringing' && ['busy', 'no-answer', 'failed', 'canceled'].includes(req.body?.CallStatus)) await finishAttempt(a.id, 'no_answer');
  res.status(204).end();
});
