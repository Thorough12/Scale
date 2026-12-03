// Full-screen "Can you cover a shift?" prompt shown to an aide while the call-out rings them.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../lib/api';
import { Icon } from '../lib/icons';
import { fmtDay, fmtRange } from '../lib/format';
import { Dialog, useFail, useToast } from './ui';
import type { IncomingCall } from '../hooks/useLive';

export function IncomingCallDialog({ call, onDone }: { call: IncomingCall; onDone: () => void }) {
  const [left, setLeft] = useState(call.ringSeconds);
  const [busy, setBusy] = useState(false);
  const answered = useRef(false);
  const toast = useToast(), fail = useFail(), navigate = useNavigate(), qc = useQueryClient();
  const s = call.shift;

  useEffect(() => {
    try { navigator.vibrate?.([400, 200, 400]); } catch { /* unsupported */ }
    const t = setInterval(() => setLeft((x) => { if (x <= 1) { clearInterval(t); onDone(); } return x - 1; }), 1000);
    return () => clearInterval(t);
  }, [call.attemptId]); // eslint-disable-line

  const answer = async (accept: boolean) => {
    answered.current = true; setBusy(true);
    try {
      const r = await post<{ accepted: boolean; shiftId?: number }>(`/shifts/calls/${call.attemptId}/respond`, { accept });
      toast(r.accepted ? "You're confirmed. The shift is on your schedule." : "Thanks — we'll ask the next aide.");
      if (r.accepted) { qc.invalidateQueries({ queryKey: ['shifts'] }); navigate(`/schedule?shift=${r.shiftId}`); }
    } catch (e) { fail(e); }
    onDone();
  };

  return <Dialog kind="call" label="Incoming shift call" onClose={() => {}} dismissable={false}>
    <div className="inner" role="alertdialog" aria-labelledby="call-title">
      <div className="rings"><Icon name="phone" /></div>
      <h2 id="call-title">Can you cover a shift?</h2>
      <p className="facts"><b>{s.care_type}</b> for {s.client_label}<br />{fmtDay(s.start_at)}, {fmtRange(s)}<br /><b>{s.distance_mi} miles</b> away in {s.city}</p>
      <div className="bar"><i style={{ animationDuration: `${call.ringSeconds}s` }} /></div>
      <p className="small">{left > 0 ? `${left} seconds to answer before we call the next aide` : 'Time is up'}</p>
      <div className="btns">
        <button className="btn big decline" disabled={busy} onClick={() => answer(false)}>Decline</button>
        <button className="btn big accept" disabled={busy} onClick={() => answer(true)}>Accept shift</button>
      </div>
    </div>
  </Dialog>;
}
