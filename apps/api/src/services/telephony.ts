// Twilio SMS and voice. Outbound texts and calls never contain PHI — only that a shift is available.
import { config } from '../config.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { decryptJSON } from '../lib/crypto.js';

export const twilioEnabled = () => !!(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM_NUMBER);

async function phoneFor(userId: number) {
  const [u] = await db.select({ phiEnc: schema.users.phiEnc }).from(schema.users).where(eq(schema.users.id, userId));
  return decryptJSON<Record<string, string>>(u?.phiEnc).phone || null;
}

async function twilio(path: string, params: Record<string, string>) {
  const auth = Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.TWILIO_ACCOUNT_SID}/${path}`, {
    method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params), signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${await r.text()}`);
  return (await r.json()) as { sid: string };
}

export async function sendSms(userId: number, text: string) {
  if (!twilioEnabled()) return { simulated: true as const };
  const to = await phoneFor(userId); if (!to) return { skipped: 'no phone' };
  return twilio('Messages.json', { To: to, From: config.TWILIO_FROM_NUMBER!, Body: text });
}

export async function placeCall(userId: number, attemptId: number, ringSeconds: number) {
  if (!twilioEnabled()) return { simulated: true as const };
  const to = await phoneFor(userId); if (!to) return { skipped: 'no phone' };
  return twilio('Calls.json', {
    To: to, From: config.TWILIO_FROM_NUMBER!, Timeout: String(ringSeconds),
    Url: `${config.PUBLIC_URL}/api/telephony/voice/${attemptId}`,
    StatusCallback: `${config.PUBLIC_URL}/api/telephony/status/${attemptId}`,
  });
}
