// PHI field encryption (AES-256-GCM) with a versioned keyring so keys can be rotated
// without downtime: new writes use PHI_ACTIVE_KEY, old ciphertext still decrypts with its own key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

function loadKeyring(): Map<string, Buffer> {
  let spec = config.PHI_KEYS;
  if (!spec && config.PHI_KEY_PASSPHRASE) {
    // A high-entropy passphrase from Secrets Manager becomes key v1.
    return new Map([['v1', crypto.createHash('sha256').update(config.PHI_KEY_PASSPHRASE).digest()]]);
  }
  if (!spec) {
    // Development only: generate a local key file. Production refuses to start without PHI_KEYS.
    const file = path.resolve(config.UPLOAD_DIR, '..', '.dev-phi-key');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, `v1:${crypto.randomBytes(32).toString('base64')}`, { mode: 0o600 });
    spec = fs.readFileSync(file, 'utf8').trim();
  }
  const ring = new Map<string, Buffer>();
  for (const part of spec.split(',')) {
    const [id, b64] = part.trim().split(':');
    const key = Buffer.from(b64 ?? '', 'base64');
    if (!id || key.length !== 32) throw new Error(`PHI key "${id}" must be 32 bytes, base64-encoded`);
    ring.set(id, key);
  }
  if (!ring.has(config.PHI_ACTIVE_KEY)) throw new Error(`PHI_ACTIVE_KEY "${config.PHI_ACTIVE_KEY}" is not in PHI_KEYS`);
  return ring;
}
const KEYS = loadKeyring();

/** Format: <keyId>.<iv>.<tag>.<ciphertext>, all base64url. */
export function encrypt(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const plaintext = typeof value === 'string' ? value : JSON.stringify(value);
  const keyId = config.PHI_ACTIVE_KEY;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEYS.get(keyId)!, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [keyId, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(blob: string | null | undefined): string | null {
  if (!blob) return null;
  const [keyId, iv, tag, ct] = blob.split('.');
  const key = KEYS.get(keyId!);
  if (!key) throw new Error(`Unknown PHI key "${keyId}"`);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv!, 'base64url'));
  d.setAuthTag(Buffer.from(tag!, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct!, 'base64url')), d.final()]).toString('utf8');
}

export function decryptJSON<T = Record<string, string>>(blob: string | null | undefined, fallback = {} as T): T {
  try { return blob ? (JSON.parse(decrypt(blob)!) as T) : fallback; } catch { return fallback; }
}
export const needsRotation = (blob: string | null) => !!blob && !blob.startsWith(`${config.PHI_ACTIVE_KEY}.`);

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
