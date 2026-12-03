import type { Shift, ShiftStatus } from '@hearth/shared';

export const fmtTime = (iso: string | Date) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtDay = (iso: string | Date) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtLongDay = (iso: string | Date) => new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
export const fmtRange = (s: Pick<Shift, 'start_at' | 'end_at'>) => `${fmtTime(s.start_at)} – ${fmtTime(s.end_at)}`;
export const fmtDateTime = (iso: string | Date) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
export const hours = (s: Pick<Shift, 'start_at' | 'end_at'>) => Math.round(((+new Date(s.end_at) - +new Date(s.start_at)) / 36e5) * 10) / 10;
export const dayKey = (d: string | Date) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
export const startOfDay = (d: Date | string) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const mondayOf = (d: Date) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
/** Compact board time: 7a, 2:30p */
export const shortTime = (iso: string) => { const d = new Date(iso); const h = d.getHours(), m = d.getMinutes(); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'a' : 'p'}`; };
export function ago(iso: string | Date) {
  const s = (Date.now() - +new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export const fullName = (u?: { first_name: string; last_name: string } | null) => (u ? `${u.first_name} ${u.last_name}` : '');
export const STATUS_LABEL: Record<ShiftStatus, string> = { scheduled: 'Covered', open: 'Needs coverage', requested: 'Requested', cancelled: 'Cancelled', completed: 'Completed', declined: 'Declined' };
export const ROLE_LABEL = { admin: 'Agency staff', aide: 'Aide', client: 'Client' } as const;
