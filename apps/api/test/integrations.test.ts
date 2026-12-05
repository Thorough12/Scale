// Amazon Translate and AWS End User Messaging adapters, with the AWS SDK calls stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslateTextCommand } from '@aws-sdk/client-translate';
import { SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';

const phone = vi.hoisted(() => ({ value: '(555) 201-3344' as string | undefined, consent: 'granted' as string | null }));
vi.mock('../src/db/index.js', () => ({
  schema: { users: { id: 'id', phiEnc: 'phiEnc' } },
  db: {
    select: () => ({ from: () => ({ where: async () => {
      const { encrypt } = await import('../src/lib/crypto.js');
      return [{ phiEnc: encrypt(phone.value ? { phone: phone.value } : {}), smsConsent: phone.consent }];
    } }) }),
  },
}));
vi.mock('drizzle-orm', async (orig) => ({ ...(await orig<typeof import('drizzle-orm')>()), eq: () => ({}) }));

const { config } = await import('../src/config.js');
const { translate, awsTranslateClient } = await import('../src/services/translate.js');
const { sendSms, smsProvider, toE164, awsSmsClient } = await import('../src/services/telephony.js');

const saved = { ...config };
beforeEach(() => { phone.value = '(555) 201-3344'; phone.consent = 'granted'; });
afterEach(() => { Object.assign(config, saved); vi.restoreAllMocks(); });

describe('Amazon Translate', () => {
  it('translates with auto-detected source language', async () => {
    config.TRANSLATE_PROVIDER = 'aws';
    const send = vi.spyOn(awsTranslateClient(), 'send').mockResolvedValue({ TranslatedText: 'Hola', SourceLanguageCode: 'en' } as never);
    await expect(translate('Hello', 'es')).resolves.toEqual({ text: 'Hola', detected: 'en', provider: 'Amazon Translate' });
    const cmd = send.mock.calls[0]![0] as TranslateTextCommand;
    expect(cmd.input).toEqual({ Text: 'Hello', SourceLanguageCode: 'auto', TargetLanguageCode: 'es' });
  });
  it('explains unsupported languages instead of failing generically', async () => {
    config.TRANSLATE_PROVIDER = 'aws';
    vi.spyOn(awsTranslateClient(), 'send').mockRejectedValue(Object.assign(new Error('x'), { name: 'UnsupportedLanguagePairException' }) as never);
    await expect(translate('Hello', 'yi')).rejects.toMatchObject({ status: 422 });
  });
  it('hides AWS error details from users', async () => {
    config.TRANSLATE_PROVIDER = 'aws';
    vi.spyOn(awsTranslateClient(), 'send').mockRejectedValue(new Error('AccessDenied arn:aws:iam::123') as never);
    await expect(translate('Hello', 'es')).rejects.toMatchObject({ status: 502, message: 'Translation failed. Please try again.' });
  });
});

describe('Text messages', () => {
  it('normalizes phone numbers to E.164', () => {
    expect(toE164('(555) 201-3344')).toBe('+15552013344');
    expect(toE164('1-555-201-3344')).toBe('+15552013344');
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(toE164('201-3344')).toBeNull();
  });
  it('picks AWS when a sending number is set, Twilio otherwise, and nothing when neither is', () => {
    Object.assign(config, { SMS_PROVIDER: 'auto', AWS_SMS_FROM: '', TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '', TWILIO_FROM_NUMBER: '' });
    expect(smsProvider()).toBeNull();
    Object.assign(config, { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM_NUMBER: '+15550000000' });
    expect(smsProvider()).toBe('twilio');
    config.AWS_SMS_FROM = '+15551112222';
    expect(smsProvider()).toBe('aws');
    config.SMS_PROVIDER = 'twilio';
    expect(smsProvider()).toBe('twilio');
    config.SMS_PROVIDER = 'none';
    expect(smsProvider()).toBeNull();
  });
  it('sends through AWS End User Messaging', async () => {
    Object.assign(config, { SMS_PROVIDER: 'auto', AWS_SMS_FROM: '+15551112222', AWS_SMS_CONFIGURATION_SET: '' });
    const send = vi.spyOn(awsSmsClient(), 'send').mockResolvedValue({ MessageId: 'm-1' } as never);
    await expect(sendSms(7, 'Coverage needed near you. Open Swift for details.')).resolves.toEqual({ sid: 'm-1', provider: 'aws' });
    expect((send.mock.calls[0]![0] as SendTextMessageCommand).input).toEqual({
      DestinationPhoneNumber: '+15552013344', OriginationIdentity: '+15551112222',
      MessageBody: 'Coverage needed near you. Open Swift for details.', MessageType: 'TRANSACTIONAL',
    });
  });
  it('skips people without a usable phone number', async () => {
    Object.assign(config, { SMS_PROVIDER: 'auto', AWS_SMS_FROM: '+15551112222' });
    const send = vi.spyOn(awsSmsClient(), 'send');
    phone.value = undefined;
    await expect(sendSms(7, 'x')).resolves.toEqual({ skipped: 'no phone' });
    phone.value = '12345';
    await expect(sendSms(7, 'x')).resolves.toEqual({ skipped: 'invalid phone' });
    expect(send).not.toHaveBeenCalled();
  });
  it('never texts an aide who has not opted in', async () => {
    Object.assign(config, { SMS_PROVIDER: 'auto', AWS_SMS_FROM: '+15551112222' });
    const send = vi.spyOn(awsSmsClient(), 'send');
    for (const consent of [null, 'declined']) {
      phone.consent = consent;
      await expect(sendSms(7, 'x')).resolves.toEqual({ skipped: 'no consent' });
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('only simulates when texting is not set up', async () => {
    Object.assign(config, { SMS_PROVIDER: 'auto', AWS_SMS_FROM: '', TWILIO_ACCOUNT_SID: '' });
    await expect(sendSms(7, 'x')).resolves.toEqual({ simulated: true });
  });
});
