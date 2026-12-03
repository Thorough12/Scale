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

  DATABASE_URL: z.string().default('postgresql://postgres@localhost:5432/hearth'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  UPLOAD_DIR: z.string().default('./data/uploads'),

  // Keyring for PHI field encryption: "v1:<base64 32 bytes>,v2:<base64>"; PHI_ACTIVE_KEY selects the key for new writes.
  PHI_KEYS: z.string().optional(),
  PHI_ACTIVE_KEY: z.string().default('v1'),

  SESSION_IDLE_MINUTES: z.coerce.number().default(15),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().default(12),
  MAX_FAILED_LOGINS: z.coerce.number().default(5),
  LOCKOUT_MINUTES: z.coerce.number().default(15),
  BCRYPT_ROUNDS: z.coerce.number().default(12),
  REQUIRE_MFA_FOR_ADMINS: bool.default('false'),

  DISPATCH_RADIUS_MILES: z.coerce.number().default(10),
  CALL_RING_SECONDS: z.coerce.number().default(30),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),

  TRANSLATE_PROVIDER: z.enum(['google', 'deepl', 'libretranslate', 'none']).default('none'),
  GOOGLE_TRANSLATE_API_KEY: z.string().optional(),
  DEEPL_API_KEY: z.string().optional(),
  LIBRETRANSLATE_URL: z.string().optional(),
  LIBRETRANSLATE_API_KEY: z.string().optional(),

  GEOCODER: z.enum(['census', 'google', 'none']).default('census'),
  GOOGLE_GEOCODING_API_KEY: z.string().optional(),

  DEMO_LOGINS: bool.default('true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = { ...parsed.data, IS_PROD: parsed.data.NODE_ENV === 'production' };

if (config.IS_PROD) {
  const missing = (['PHI_KEYS'] as const).filter((k) => !config[k]);
  if (missing.length) { console.error(`Missing required production settings: ${missing.join(', ')}`); process.exit(1); }
  if (config.DEMO_LOGINS) config.DEMO_LOGINS = false;
}
