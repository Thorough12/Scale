// Types, constants and validation schemas shared by the API and the web app.
import { z } from 'zod';

export const ROLES = ['admin', 'aide', 'client'] as const;
export type Role = (typeof ROLES)[number];

export const SHIFT_STATUSES = ['requested', 'open', 'scheduled', 'cancelled', 'completed', 'declined'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const CARE_TYPES = [
  'Personal care', 'Companionship', 'Skilled nursing', 'Respite', 'Overnight', 'Live-in', 'Medication reminders', 'Transportation',
] as const;

export const LANGUAGES: Record<string, string> = {
  en: 'English', es: 'Español', zh: '中文', ht: 'Kreyòl ayisyen', ru: 'Русский', vi: 'Tiếng Việt', ko: '한국어', ar: 'العربية',
  fr: 'Français', pt: 'Português', pl: 'Polski', tl: 'Tagalog', bn: 'বাংলা', hi: 'हिन्दी', it: 'Italiano', yi: 'ייִדיש',
};
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as [string, ...string[]];

/** Demographic / clinical fields. All of these are stored encrypted. */
export const PHI_FIELDS = {
  common: ['dob', 'gender', 'phone', 'street', 'unit', 'state', 'race', 'ethnicity', 'marital_status', 'languages_spoken',
    'emergency_name', 'emergency_relationship', 'emergency_phone'],
  client: ['medicaid_id', 'insurance', 'physician', 'diagnoses', 'allergies', 'mobility', 'care_needs', 'aide_preferences'],
  aide: ['certifications', 'cert_expiry', 'hire_date', 'transportation', 'skills', 'availability'],
  admin: ['title'],
} as const;
export const SELF_EDITABLE_FIELDS = ['phone', 'street', 'unit', 'state', 'emergency_name', 'emergency_relationship', 'emergency_phone',
  'languages_spoken', 'availability'] as const;
export type Phi = Partial<Record<string, string>>;

export const CALL_STATUSES = ['queued', 'ringing', 'accepted', 'declined', 'no_answer', 'skipped'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const CAMPAIGN_STATUSES = ['active', 'filled', 'exhausted', 'stopped'] as const;

// ---------- request schemas ----------
const phiSchema = z.record(z.string(), z.string().max(2000)).optional();
const optCoord = z.union([z.coerce.number().min(-180).max(180), z.literal('')]).optional();

export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });
export const mfaCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.') });
/** Text-alert consent wording shown to aides. Bump the version whenever the wording changes. */
export const SMS_CONSENT_VERSION = '2026-12-04';
export const smsConsentText = (brand: string) =>
  `I agree to receive shift-coverage alerts by text message from ${brand} at the mobile number in my profile. ` +
  'Message frequency varies. Message and data rates may apply. Reply HELP for help or STOP to opt out at any time. ' +
  'Consent is not a condition of employment.';
export const smsConsentSchema = z.object({ consent: z.boolean(), version: z.literal(SMS_CONSENT_VERSION) });

export const passwordChangeSchema = z.object({ current: z.string().min(1), next: z.string().max(200) });

export const createUserSchema = z.object({
  role: z.enum(ROLES),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  first_name: z.string().trim().min(1, 'First name is required.').max(80),
  last_name: z.string().trim().min(1, 'Last name is required.').max(80),
  preferred_language: z.enum(LANGUAGE_CODES).default('en'),
  city: z.string().max(80).optional().default(''),
  zip: z.string().max(10).optional().default(''),
  lat: optCoord, lng: optCoord,
  phi: phiSchema,
});
// No defaults here: fields left out of an update must keep their current values.
export const updateUserSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').optional(),
  first_name: z.string().trim().min(1, 'First name is required.').max(80).optional(),
  last_name: z.string().trim().min(1, 'Last name is required.').max(80).optional(),
  preferred_language: z.enum(LANGUAGE_CODES).optional(),
  city: z.string().max(80).optional(),
  zip: z.string().max(10).optional(),
  lat: optCoord, lng: optCoord,
  phi: phiSchema,
});

export const shiftTimesSchema = z.object({ start_at: z.string().datetime(), end_at: z.string().datetime() })
  .refine((v) => new Date(v.end_at) > new Date(v.start_at), { message: 'The end time must be after the start time.' })
  .refine((v) => +new Date(v.end_at) - +new Date(v.start_at) <= 24 * 3600e3, { message: 'A single shift can be at most 24 hours. Use Live-in for longer care.' });

export const createShiftSchema = z.object({
  start_at: z.string().datetime(), end_at: z.string().datetime(),
  care_type: z.enum(CARE_TYPES).default('Personal care'),
  notes: z.string().max(2000).optional().default(''),
  client_id: z.coerce.number().int().positive().optional(),
  aide_id: z.union([z.coerce.number().int().positive(), z.null(), z.literal('')]).optional(),
  repeat_weeks: z.coerce.number().int().min(1).max(12).default(1),
});
export const updateShiftSchema = z.object({
  start_at: z.string().datetime().optional(), end_at: z.string().datetime().optional(),
  care_type: z.enum(CARE_TYPES).optional(), notes: z.string().max(2000).optional(),
});
export const reasonSchema = z.object({ reason: z.string().max(300).optional().default('') });
export const assignSchema = z.object({ aide_id: z.coerce.number().int().positive() });
export const approveSchema = z.object({ aide_id: z.coerce.number().int().positive().optional() });
export const respondSchema = z.object({ accept: z.boolean() });

export const sendMessageSchema = z.object({
  recipient_id: z.coerce.number().int().positive(),
  subject: z.string().trim().max(200).optional().default(''),
  body: z.string().trim().min(1, 'Write a message before sending.').max(10000),
  parent_id: z.coerce.number().int().positive().optional(),
});
export const translateSchema = z.object({ text: z.string().max(5000), target: z.enum(LANGUAGE_CODES), source: z.string().optional() });

// ---------- response shapes ----------
export interface PersonRef { id: number; first_name: string; last_name: string; has_photo?: boolean; role?: Role; city?: string | null; preferred_language?: string }
export interface Shift {
  id: number; start_at: string; end_at: string; status: ShiftStatus; care_type: string; cancel_reason?: string | null;
  client: PersonRef; aide: PersonRef | null; notes?: string; distance_mi?: number | null; conflict?: boolean;
}
export interface CallAttempt {
  id: number; aide_id: number; position: number; distance_mi: number | null; status: CallStatus; channel: string | null;
  started_at: string | null; ended_at: string | null; first_name: string; last_name: string; has_photo: boolean;
}
export interface Campaign { id: number; shift_id: number; status: (typeof CAMPAIGN_STATUSES)[number]; created_at: string; ended_at: string | null; attempts: CallAttempt[]; shift?: Shift }
export interface PublicShiftSummary { id: number; start_at: string; end_at: string; care_type: string; client_label: string; city: string | null; distance_mi: number | null }

/** Server-sent event names pushed to browsers. */
export type LiveEvent =
  | { type: 'notification'; data: { id: number; kind: string; title: string; body: string | null; link: string | null } }
  | { type: 'incoming_call'; data: { attemptId: number; ringSeconds: number; shift: PublicShiftSummary } }
  | { type: 'call_ended'; data: { attemptId: number; status: string } }
  | { type: 'campaign'; data: Campaign }
  | { type: 'schedule_changed'; data: { shiftId?: number } }
  | { type: 'open_shifts_changed'; data: Record<string, never> }
  | { type: 'mail'; data: Record<string, never> }
  | { type: 'session_expired'; data: Record<string, never> };

export function passwordProblems(pw: string): string[] {
  const p: string[] = [];
  if (!pw || pw.length < 12) p.push('at least 12 characters');
  if (!/[a-z]/.test(pw)) p.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) p.push('an uppercase letter');
  if (!/\d/.test(pw)) p.push('a number');
  if (!/[^A-Za-z0-9]/.test(pw)) p.push('a symbol');
  return p;
}
