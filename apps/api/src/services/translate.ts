// Translation provider adapters. Use a provider covered by a BAA: Amazon Translate is HIPAA-eligible
// under the AWS BAA, or self-host LibreTranslate so message text never leaves your infrastructure.
import { TranslateClient, TranslateTextCommand } from '@aws-sdk/client-translate';
import { LANGUAGES } from '@swift/shared';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';

export const translationEnabled = () => config.TRANSLATE_PROVIDER !== 'none';
export { LANGUAGES };

let awsTranslate: TranslateClient | undefined;
/** Exposed for tests. */
export function awsTranslateClient() {
  awsTranslate ??= new TranslateClient({ region: config.AWS_REGION, maxAttempts: 3 });
  return awsTranslate;
}

export async function translate(text: string, target: string, source?: string): Promise<{ text: string; detected?: string; provider: string }> {
  const p = config.TRANSLATE_PROVIDER;
  const opts = { signal: AbortSignal.timeout(10000) };
  if (p === 'aws') {
    try {
      const r = await awsTranslateClient().send(new TranslateTextCommand({
        Text: text, SourceLanguageCode: source ?? 'auto', TargetLanguageCode: target,
      }), { abortSignal: AbortSignal.timeout(10000) });
      return { text: r.TranslatedText ?? '', detected: r.SourceLanguageCode ?? source, provider: 'Amazon Translate' };
    } catch (err: any) {
      if (err?.name === 'UnsupportedLanguagePairException') throw httpError(422, 'That language pair is not supported for translation.');
      if (err?.name === 'DetectedLanguageLowConfidenceException') throw httpError(422, 'Could not tell what language this is. Try a longer message.');
      throw httpError(502, 'Translation failed. Please try again.');
    }
  }
  if (p === 'google' && config.GOOGLE_TRANSLATE_API_KEY) {
    const r = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${config.GOOGLE_TRANSLATE_API_KEY}`, {
      ...opts, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: text, target, ...(source ? { source } : {}), format: 'text' }),
    });
    const j = (await r.json()) as any;
    if (!r.ok) throw httpError(502, j.error?.message ?? 'Translation failed.');
    const t = j.data.translations[0];
    return { text: t.translatedText, detected: t.detectedSourceLanguage ?? source, provider: 'Google Cloud Translation' };
  }
  if (p === 'deepl' && config.DEEPL_API_KEY) {
    const host = config.DEEPL_API_KEY.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const tl = target === 'pt' ? 'PT-BR' : target === 'en' ? 'EN-US' : target.toUpperCase();
    const r = await fetch(`https://${host}/v2/translate`, {
      ...opts, method: 'POST', headers: { Authorization: `DeepL-Auth-Key ${config.DEEPL_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: [text], target_lang: tl }),
    });
    const j = (await r.json()) as any;
    if (!r.ok) throw httpError(502, j.message ?? 'Translation failed.');
    return { text: j.translations[0].text, detected: j.translations[0].detected_source_language?.toLowerCase(), provider: 'DeepL' };
  }
  if (p === 'libretranslate' && config.LIBRETRANSLATE_URL) {
    const r = await fetch(`${config.LIBRETRANSLATE_URL.replace(/\/$/, '')}/translate`, {
      ...opts, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: text, source: source ?? 'auto', target, format: 'text', api_key: config.LIBRETRANSLATE_API_KEY }),
    });
    const j = (await r.json()) as any;
    if (!r.ok) throw httpError(502, j.error ?? 'Translation failed.');
    return { text: j.translatedText, detected: j.detectedLanguage?.language ?? source, provider: 'LibreTranslate' };
  }
  throw httpError(503, 'Translation is not set up yet. An administrator needs to add a translation provider.');
}
