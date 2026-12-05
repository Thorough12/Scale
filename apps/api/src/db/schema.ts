// Database schema (Drizzle ORM, PostgreSQL). Columns ending in `_enc` hold AES-256-GCM ciphertext.
import { sql } from 'drizzle-orm';
import {
  pgTable, serial, integer, text, timestamp, boolean, doublePrecision, pgEnum, index, uniqueIndex, bigint, jsonb,
} from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['admin', 'aide', 'client']);
export const userStatusEnum = pgEnum('user_status', ['active', 'disabled', 'deleted']);
export const shiftStatusEnum = pgEnum('shift_status', ['requested', 'open', 'scheduled', 'cancelled', 'completed', 'declined']);
export const campaignStatusEnum = pgEnum('campaign_status', ['active', 'filled', 'exhausted', 'stopped']);
export const callStatusEnum = pgEnum('call_status', ['queued', 'ringing', 'accepted', 'declined', 'no_answer', 'skipped']);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const agencies = pgTable('agencies', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  agencyId: integer('agency_id').notNull().references(() => agencies.id),
  role: roleEnum('role').notNull(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  status: userStatusEnum('status').notNull().default('active'),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  photoFile: text('photo_file'),
  // Location for the dispatch radius. Kept unencrypted so distance can be computed; rounded to ~110 m.
  city: text('city'), zip: text('zip'),
  lat: doublePrecision('lat'), lng: doublePrecision('lng'),
  phiEnc: text('phi_enc'),
  mfaSecretEnc: text('mfa_secret_enc'),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  // Text-message consent (TCPA / carrier rules): null = not asked yet, 'granted' or 'declined', with when and which wording.
  smsConsent: text('sms_consent'),
  smsConsentAt: ts('sms_consent_at'),
  smsConsentVersion: text('sms_consent_version'),
  lastLoginAt: ts('last_login_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
  index('users_agency_role_idx').on(t.agencyId, t.role, t.status),
]);

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  csrf: text('csrf').notNull(),
  mfaPending: boolean('mfa_pending').notNull().default(false),
  ip: text('ip'), userAgent: text('user_agent'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  lastSeen: bigint('last_seen', { mode: 'number' }).notNull(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

export const shifts = pgTable('shifts', {
  id: serial('id').primaryKey(),
  agencyId: integer('agency_id').notNull().references(() => agencies.id),
  clientId: integer('client_id').notNull().references(() => users.id),
  aideId: integer('aide_id').references(() => users.id),
  startAt: ts('start_at').notNull(),
  endAt: ts('end_at').notNull(),
  status: shiftStatusEnum('status').notNull(),
  careType: text('care_type').notNull().default('Personal care'),
  notesEnc: text('notes_enc'),
  createdBy: integer('created_by').references(() => users.id),
  cancelledBy: integer('cancelled_by').references(() => users.id),
  cancelReason: text('cancel_reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('shifts_agency_time_idx').on(t.agencyId, t.startAt),
  index('shifts_aide_idx').on(t.aideId, t.startAt),
  index('shifts_client_idx').on(t.clientId, t.startAt),
]);

export const shiftEvents = pgTable('shift_events', {
  id: serial('id').primaryKey(),
  shiftId: integer('shift_id').notNull().references(() => shifts.id),
  actorId: integer('actor_id').references(() => users.id),
  kind: text('kind').notNull(),
  detail: jsonb('detail'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('shift_events_shift_idx').on(t.shiftId)]);

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  link: text('link'),
  readAt: ts('read_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.readAt)]);

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  agencyId: integer('agency_id').notNull().references(() => agencies.id),
  senderId: integer('sender_id').notNull().references(() => users.id),
  recipientId: integer('recipient_id').notNull().references(() => users.id),
  parentId: integer('parent_id'),
  subjectEnc: text('subject_enc').notNull(),
  bodyEnc: text('body_enc').notNull(),
  lang: text('lang'),
  readAt: ts('read_at'),
  senderDeleted: boolean('sender_deleted').notNull().default(false),
  recipientDeleted: boolean('recipient_deleted').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('messages_recipient_idx').on(t.recipientId, t.createdAt), index('messages_sender_idx').on(t.senderId, t.createdAt)]);

export const callCampaigns = pgTable('call_campaigns', {
  id: serial('id').primaryKey(),
  shiftId: integer('shift_id').notNull().references(() => shifts.id),
  status: campaignStatusEnum('status').notNull(),
  filledBy: integer('filled_by').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
  endedAt: ts('ended_at'),
}, (t) => [index('call_campaigns_shift_idx').on(t.shiftId)]);

export const callAttempts = pgTable('call_attempts', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').notNull().references(() => callCampaigns.id),
  aideId: integer('aide_id').notNull().references(() => users.id),
  position: integer('position').notNull(),
  distanceMi: doublePrecision('distance_mi'),
  status: callStatusEnum('status').notNull(),
  channel: text('channel'),
  providerSid: text('provider_sid'),
  startedAt: ts('started_at'),
  endedAt: ts('ended_at'),
}, (t) => [index('call_attempts_campaign_idx').on(t.campaignId, t.position)]);

// Append-only, hash-chained (HIPAA §164.312(b)). UPDATE/DELETE are blocked by a trigger in the migration.
export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  ts: ts('ts').notNull(),
  agencyId: integer('agency_id'),
  userId: integer('user_id'),
  action: text('action').notNull(),
  resource: text('resource'),
  resourceId: text('resource_id'),
  outcome: text('outcome').notNull().default('success'),
  ip: text('ip'),
  detail: text('detail'),
  prevHash: text('prev_hash').notNull(),
  hash: text('hash').notNull(),
}, (t) => [index('audit_agency_idx').on(t.agencyId, t.id)]);
