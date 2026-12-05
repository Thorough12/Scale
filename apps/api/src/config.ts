// Environment configuration, validated at startup so misconfiguration fails fast.
import 'dotenv/config';
import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0', 'on', 'off']).transform((v) => ['true', '1', 'on'].includes(v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().default(0),
  TIMEZONE: z.string().default('America/New_York'),
  LOG_LEVEL: z.string().default('info'),

  DATABASE_URL: z.string().default('postgresql://postgres@localhost:5432/swift'),
  // Alternative to DATABASE_URL (used on AWS, where the password is injected from Secrets Manager)
  DB_HOST: z.string().optional(), DB_PORT: z.coerce.number().default(5432), DB_NAME: z.string().default('swift'),
  DB_USER: z.string().optional(), DB_PASSWORD: z.string().optional(),
  DB_CA_FILE: z.string().optional(), // CA bundle for verifying the database's TLS certificate (e.g. Amazon RDS)
  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_HOST: z.string().optional(), REDIS_PORT: z.coerce.number().default(6379), REDIS_AUTH_TOKEN: z.string().optional(),
  UPLOAD_DIR: z.string().default('./data/uploads'),

  // Keyring for PHI field encryption: "v1:<base64 32 bytes>,v2:<base64>"; PHI_ACTIVE_KEY selects the key for new writes.
  PHI_KEYS: z.string().optional(),
  PHI_ACTIVE_KEY: z.string().default('v1'),
  // Alternative to PHI_KEYS: a long random passphrase from a secrets manager; key v1 = SHA-256(passphrase)
  PHI_KEY_PASSPHRASE: z.string().min(32).optional(),

  // First-run setup: creates the agency and its first admin when the database has no users
  BOOTSTRAP_AGENCY_NAME: z.string().optional(),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),

  SESSION_IDLE_MINUTES: z.coerce.number().default(15),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().default(12),
  MAX_FAILED_LOGINS: z.coerce.number().default(5),
  LOCKOUT_MINUTES: z.coerce.number().default(15),
  BCRYPT_ROUNDS: z.coerce.number().default(12),
  REQUIRE_MFA_FOR_ADMINS: bool.default(false),

  DISPATCH_RADIUS_MILES: z.coerce.number().default(10),
  CALL_RING_SECONDS: z.coerce.number().default(30),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),

  // Text messages: 'auto' uses AWS End User Messaging when AWS_SMS_FROM is set, otherwise Twilio when configured.
  SMS_PROVIDER: z.enum(['auto', 'aws', 'twilio', 'none']).default('auto'),
  // AWS End User Messaging sending identity: a registered phone number (+15551234567), its ID, or its ARN.
  AWS_SMS_FROM: z.string().optional(),
  AWS_SMS_CONFIGURATION_SET: z.string().optional(),
  AWS_REGION: z.string().optional(),
  // Shown on the public privacy policy and text-message terms pages
  LEGAL_CONTACT_EMAIL: z.string().optional(),

  TRANSLATE_PROVIDER: z.enum(['aws', 'google', 'deepl', 'libretranslate', 'none']).default('none'),
  GOOGLE_TRANSLATE_API_KEY: z.string().optional(),
  DEEPL_API_KEY: z.string().optional(),
  LIBRETRANSLATE_URL: z.string().optional(),
  LIBRETRANSLATE_API_KEY: z.string().optional(),

  GEOCODER: z.enum(['census', 'google', 'none']).default('census'),
  GOOGLE_GEOCODING_API_KEY: z.string().optional(),

  DEMO_LOGINS: bool.default(true),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
const d = parsed.data;
export const config = {
  ...d,
  IS_PROD: d.NODE_ENV === 'production',
  DATABASE_URL: d.DB_HOST
    ? `postgresql://${encodeURIComponent(d.DB_USER ?? '')}:${encodeURIComponent(d.DB_PASSWORD ?? '')}@${d.DB_HOST}:${d.DB_PORT}/${d.DB_NAME}`
    : d.DATABASE_URL,
  REDIS_URL: d.REDIS_HOST
    ? `rediss://${d.REDIS_AUTH_TOKEN ? `:${encodeURIComponent(d.REDIS_AUTH_TOKEN)}@` : ''}${d.REDIS_HOST}:${d.REDIS_PORT}`
    : d.REDIS_URL,
};

if (config.IS_PROD) {
  if (!config.PHI_KEYS && !config.PHI_KEY_PASSPHRASE) { console.error('Missing required production setting: PHI_KEYS or PHI_KEY_PASSPHRASE'); process.exit(1); }
  if (config.DEMO_LOGINS) config.DEMO_LOGINS = false;
}
