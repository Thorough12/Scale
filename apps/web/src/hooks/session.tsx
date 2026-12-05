// Signed-in user context.
import { createContext, useContext } from 'react';
import type { Role } from '@swift/shared';

export type Me = { id: number; role: Role; email: string; first_name: string; last_name: string; preferred_language: string; has_photo: boolean; city: string | null; mfa_enabled: boolean; must_change_password: boolean;
  sms_consent?: 'granted' | 'declined' | null; sms_consent_at?: string | null };
export type Session = { user: Me; agency: { id: number; name: string; phone: string | null }; idleMinutes: number; radiusMiles: number; requireMfa: boolean;
  languages: Record<string, string>; translateEnabled: boolean; refresh: () => Promise<void>; signOut: (msg?: string) => Promise<void> };

export const SessionCtx = createContext<Session | null>(null);
export const useSession = () => useContext(SessionCtx)!;
