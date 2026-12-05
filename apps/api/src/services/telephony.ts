// Outbound texts (AWS End User Messaging or Twilio) and voice calls (Twilio).
// Texts and calls never contain PHI — only that a shift is available.
import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { config } from '../config.js';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { decryptJSON } from '../lib/crypto.js';

export const twilioEnabled = () => !!(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM_NUMBER);
const awsSmsReady = () => !!config.AWS_SMS_FROM;

/** Which service sends text messages, or null when texting is off (texts are then only logged as simulated). */
export function smsProvider(): 'aws' | 'twilio' | null {
  switch (config.SMS_PROVIDER) {
    case 'aws': return awsSmsReady() ? 'aws' : null;
    case 'twilio': return twilioEnabled() ? 'twilio' : null;
    case 'none': return null;
    default: return awsSmsReady() ? 'aws' : twilioEnabled() ? 'twilio' : null;
  }
}

let awsSms: PinpointSMSVoiceV2Client | undefined;
/** Exposed for tests. */
export function awsSmsClient() {
  awsSms ??= new PinpointSMSVoiceV2Client({ region: config.AWS_REGION, maxAttempts: 3 });
  return awsSms;
}

async function contactFor(userId: number) {
  const [u] = await db.select({ phiEnc: schema.users.phiEnc, smsConsent: schema.users.smsConsent }).from(schema.users).where(eq(schema.users.id, userId));
  return { phone: decryptJSON<Record<string, string>>(u?.phiEnc).phone || null, smsConsent: u?.smsConsent ?? null };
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

/** Normalizes a US/E.164 phone number; returns null if it can't be dialed. */
export function toE164(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  const d = digits.replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return null;
}

export async function sendSms(userId: number, text: string) {
  const provider = smsProvider();
  if (!provider) return { simulated: true as const };
  const { phone: raw, smsConsent } = await contactFor(userId);
  // Carriers and the TCPA require recorded opt-in before any text is sent.
  if (smsConsent !== 'granted') return { skipped: 'no consent' };
  if (!raw) return { skipped: 'no phone' };
  const to = toE164(raw); if (!to) return { skipped: 'invalid phone' };
  if (provider === 'aws') {
    const r = await awsSmsClient().send(new SendTextMessageCommand({
      DestinationPhoneNumber: to, OriginationIdentity: config.AWS_SMS_FROM, MessageBody: text, MessageType: 'TRANSACTIONAL',
      ...(config.AWS_SMS_CONFIGURATION_SET ? { ConfigurationSetName: config.AWS_SMS_CONFIGURATION_SET } : {}),
    }), { abortSignal: AbortSignal.timeout(10000) });
    return { sid: r.MessageId ?? '', provider: 'aws' as const };
  }
  return twilio('Messages.json', { To: to, From: config.TWILIO_FROM_NUMBER!, Body: text });
}

export async function placeCall(userId: number, attemptId: number, ringSeconds: number) {
  if (!twilioEnabled()) return { simulated: true as const };
  const { phone: raw } = await contactFor(userId); if (!raw) return { skipped: 'no phone' };
  const to = toE164(raw); if (!to) return { skipped: 'invalid phone' };
  return twilio('Calls.json', {
    To: to, From: config.TWILIO_FROM_NUMBER!, Timeout: String(ringSeconds),
    Url: `${config.PUBLIC_URL}/api/telephony/voice/${attemptId}`,
    StatusCallback: `${config.PUBLIC_URL}/api/telephony/status/${attemptId}`,
  });
}
