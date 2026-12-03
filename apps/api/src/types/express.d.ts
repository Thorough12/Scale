import type { schema } from '../db/index.js';

type UserRow = typeof schema.users.$inferSelect;
export type SessionUser = Omit<UserRow, 'passwordHash' | 'mfaSecretEnc' | 'phiEnc'>;

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
      pendingUser?: SessionUser;
      sessionRow?: typeof schema.sessions.$inferSelect;
      sessionHash?: string;
    }
  }
}
export {};
