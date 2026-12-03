// Create or edit a shift (agency staff), or request care (client).
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CARE_TYPES, type Shift } from '@hearth/shared';
import { api, post } from '../../lib/api';
import { addDays, dayKey, fullName, startOfDay } from '../../lib/format';
import { useSession } from '../../hooks/session';
import { Dialog, DialogHead, useFail, useToast } from '../../components/ui';

type Person = { id: number; first_name: string; last_name: string; city?: string; status: string };
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function ShiftForm({ existing, onClose }: { existing?: Shift; onClose: () => void }) {
  const { user, radiusMiles } = useSession();
  const isClient = user.role === 'client';
  const qc = useQueryClient(), toast = useToast(), fail = useFail();
  const people = useQuery({ queryKey: ['people-for-form'], enabled: !isClient && !existing,
    queryFn: async () => ({ clients: await api<Person[]>('/users?role=client'), aides: await api<Person[]>('/users?role=aide') }) });
  const start0 = existing ? new Date(existing.start_at) : (() => { const x = addDays(startOfDay(new Date()), 1); x.setHours(9); return x; })();
  const end0 = existing ? new Date(existing.end_at) : new Date(start0.getTime() + 4 * 3600e3);
  const [f, setF] = useState({ client_id: '', aide_id: '', date: dayKey(start0), start: hm(start0), end: hm(end0), care_type: existing?.care_type ?? 'Personal care', repeat_weeks: '1', notes: existing?.notes ?? '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!f.date || !f.start || !f.end) return toast('Choose a date, start, and end time.', 'err');
    const s = new Date(`${f.date}T${f.start}`); let e = new Date(`${f.date}T${f.end}`);
    if (e <= s) e = addDays(e, 1); // overnight
    const body: Record<string, unknown> = { start_at: s.toISOString(), end_at: e.toISOString(), care_type: f.care_type, notes: f.notes };
    if (!isClient && !existing) Object.assign(body, { client_id: f.client_id, aide_id: f.aide_id || null, repeat_weeks: f.repeat_weeks });
    setBusy(true);
    try {
      if (existing) { await api(`/shifts/${existing.id}`, { method: 'PUT', body }); toast('Shift updated. The client and caregiver were notified.'); }
      else {
        const r = await post<{ ids: number[]; conflicts: string[] }>('/shifts', body);
        toast(isClient ? 'Request sent. The agency will confirm soon.' : r.conflicts.length ? `Created ${r.ids.length} shifts. ${r.conflicts.length} were left open because the aide was busy.` : body.aide_id ? 'Shift created and caregiver notified.' : 'Shift posted. Nearby aides were notified.');
      }
      ['shifts', 'shift', 'dashboard', 'open', 'requests'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
    } catch (err) { fail(err); }
    setBusy(false);
  };

  const title = existing ? 'Change shift' : isClient ? 'Request care' : 'New shift';
  return <Dialog kind={isClient ? 'modal' : 'drawer'} label={title} onClose={onClose}>
    <DialogHead title={title} sub={existing ? fullName(existing.client) : isClient ? 'The agency will confirm and match a caregiver.' : undefined} onClose={onClose} />
    <form className="dlg-body" id="sf" onSubmit={(e) => { e.preventDefault(); void save(); }}><div className="form-grid">
      {!isClient && !existing && <label className="field full">Client<select name="client_id" required value={f.client_id} onChange={set('client_id')}>
        <option value="">Choose a client</option>
        {people.data?.clients.filter((c) => c.status === 'active').map((c) => <option key={c.id} value={c.id}>{c.last_name}, {c.first_name} ({c.city || 'no city'})</option>)}
      </select></label>}
      <label className="field full">Date<input type="date" name="date" value={f.date} onChange={set('date')} required /></label>
      <label className="field">Start<input type="time" name="start" step={900} value={f.start} onChange={set('start')} required /></label>
      <label className="field">End<input type="time" name="end" step={900} value={f.end} onChange={set('end')} required /><span className="hint">Ends after midnight? Enter the next morning's time.</span></label>
      <label className="field full">Type of care<select name="care_type" value={f.care_type} onChange={set('care_type')}>{CARE_TYPES.map((c) => <option key={c}>{c}</option>)}</select></label>
      {!isClient && !existing && <>
        <label className="field full">Caregiver<select name="aide_id" value={f.aide_id} onChange={set('aide_id')}>
          <option value="">Leave open and notify aides within {radiusMiles} miles</option>
          {people.data?.aides.filter((a) => a.status === 'active').map((a) => <option key={a.id} value={a.id}>{a.last_name}, {a.first_name}</option>)}
        </select></label>
        <label className="field full">Repeat weekly<select name="repeat_weeks" value={f.repeat_weeks} onChange={set('repeat_weeks')}>
          {[1, 2, 4, 8, 12].map((n) => <option key={n} value={n}>{n === 1 ? 'Does not repeat' : `For ${n} weeks`}</option>)}</select></label>
      </>}
      <label className="field full">{isClient ? 'Anything the caregiver should know' : 'Notes for the caregiver'}<textarea name="notes" maxLength={2000} value={f.notes} onChange={set('notes')} /></label>
    </div></form>
    <div className="dlg-foot"><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" id="sf-save" disabled={busy} onClick={save}>{existing ? 'Save changes' : isClient ? 'Send request' : 'Create shift'}</button></div>
  </Dialog>;
}
