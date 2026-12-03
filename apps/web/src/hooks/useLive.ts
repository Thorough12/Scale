// Live updates over Server-Sent Events: refresh the right queries and surface incoming shift calls.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicShiftSummary } from '@hearth/shared';
import { useToast } from '../components/ui';
import { useSession } from './session';

export type IncomingCall = { attemptId: number; ringSeconds: number; shift: PublicShiftSummary };

export function useLive() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user, signOut } = useSession();
  const [call, setCall] = useState<IncomingCall | null>(null);
  const [endedCall, setEndedCall] = useState<number | null>(null);

  useEffect(() => {
    const es = new EventSource('/api/events');
    const on = (type: string, fn: (d: any) => void) => es.addEventListener(type, (e) => fn(JSON.parse((e as MessageEvent).data || '{}')));
    on('notification', (n) => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      if (n.kind !== 'open_shift' || user.role === 'aide') toast(n.title, ['calloff', 'unfilled', 'cancelled'].includes(n.kind) ? 'warn' : '');
    });
    on('incoming_call', (d) => setCall(d));
    on('call_ended', (d) => setEndedCall(d.attemptId));
    on('campaign', () => { qc.invalidateQueries({ queryKey: ['campaigns'] }); qc.invalidateQueries({ queryKey: ['shift'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); });
    on('schedule_changed', () => ['shifts', 'shift', 'dashboard', 'requests', 'open', 'campaigns'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })));
    on('open_shifts_changed', () => qc.invalidateQueries({ queryKey: ['open'] }));
    on('mail', () => { qc.invalidateQueries({ queryKey: ['messages'] }); qc.invalidateQueries({ queryKey: ['unread'] }); });
    on('session_expired', () => { es.close(); void signOut('You were signed out after a period of inactivity.'); });
    return () => es.close();
  }, [qc, toast, user.role, signOut]);

  return { call, endedCall, clearCall: () => setCall(null) };
}
