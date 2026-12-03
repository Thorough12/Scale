// Shift details for agency staff: approve, assign, reassign, call out, cancel, edit, history.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Campaign, Shift } from '@hearth/shared';
import { api, post } from '../../lib/api';
import { Icon } from '../../lib/icons';
import { fmtDateTime, fmtLongDay, fmtRange, fullName, hours } from '../../lib/format';
import { useSession } from '../../hooks/session';
import { Avatar, Dialog, DialogHead, StatusBadge, useConfirm, useFail, useToast } from '../../components/ui';
import { CampaignLadder } from '../../components/CampaignLadder';
import { ShiftForm } from './ShiftForm';

type Detail = Shift & {
  events: { kind: string; detail: any; created_at: string; first_name: string | null; last_name: string | null }[];
  campaign: Campaign | null;
  candidates: { id: number; first_name: string; last_name: string; has_photo: boolean; city: string | null; distance_mi: number | null; conflict: boolean }[];
};

const EVENT: Record<string, string> = {
  created: 'Created', requested: 'Requested by client', approved: 'Approved', declined: 'Declined', assigned: 'Assigned', reassigned: 'Moved to another aide',
  unassigned: 'Caregiver removed', calloff: 'Aide called off', cancelled: 'Cancelled', edited: 'Details changed', released: 'Released (aide account removed)',
};

export function ShiftDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { radiusMiles } = useSession();
  const qc = useQueryClient();
  const toast = useToast(), fail = useFail(), confirm = useConfirm();
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ['shift', id], queryFn: () => api<Detail>(`/shifts/${id}`) });

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); toast(msg); ['shift', 'shifts', 'dashboard', 'requests', 'open', 'campaigns'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }
    catch (e) { fail(e); }
  };
  if (editing && q.data) return <ShiftForm existing={q.data} onClose={() => { setEditing(false); }} />;
  const s = q.data;
  return <Dialog kind="drawer" label="Shift details" onClose={onClose}>
    {!s ? <div className="loading">{q.error ? (q.error as Error).message : 'Loading shift…'}</div> : <>
      <DialogHead title={fullName(s.client)} sub={`${fmtLongDay(s.start_at)}, ${fmtRange(s)}`} onClose={onClose} />
      {(() => {
        const active = s.campaign?.status === 'active';
        const editable = ['open', 'scheduled', 'requested'].includes(s.status) && new Date(s.end_at) > new Date();
        const cands = s.candidates.filter((c) => showAll || (c.distance_mi != null && c.distance_mi <= radiusMiles));
        return <>
          <div className="dlg-body">
            <div className="section"><StatusBadge status={s.status} /> <span className="badge plain">{s.care_type}</span> <span className="badge plain">{hours(s)} hours</span></div>
            {s.status === 'requested' && <div className="callout-box"><b>Requested by the client.</b> Approve to post it to nearby aides, or pick a caregiver below to approve and assign in one step.
              <div className="tools">
                <button className="btn sm primary" onClick={() => act(() => post(`/shifts/${id}/approve`), 'Approved. Nearby aides were notified.')}>Approve and notify nearby aides</button>
                <button className="btn sm" onClick={async () => { const r = await confirm({ title: 'Decline this request?', confirm: 'Decline request', danger: true, reason: true, reasonLabel: 'Message to the client (optional)' }); if (r) await act(() => post(`/shifts/${id}/decline`, r), 'Request declined.'); }}>Decline</button>
              </div></div>}
            {s.status === 'open' && !active && <div className="callout-box"><b>This shift needs a caregiver.</b> Assign someone below, or phone nearby aides automatically, nearest first.
              <div className="tools"><button className="btn sm warn" onClick={() => act(() => post(`/shifts/${id}/callout`), 'Calling nearby aides now.')}><Icon name="phone" /> Start calling aides</button></div></div>}
            {s.campaign && <div className="section panel"><CampaignLadder c={s.campaign} onStop={() => act(() => post(`/shifts/${id}/stop-calls`), 'Calls stopped.')} /></div>}
            <div className="section"><h3>Caregiver</h3>
              {s.aide ? <div className="cand"><Avatar u={s.aide} size="sm" /><Link to={`/person/${s.aide.id}`} onClick={onClose}><b>{fullName(s.aide)}</b></Link><span />
                {editable && <button className="btn sm" onClick={async () => { if (await confirm({ title: 'Remove this caregiver?', body: `The shift will reopen and aides within ${radiusMiles} miles will be notified.`, confirm: 'Remove and reopen' })) await act(() => post(`/shifts/${id}/unassign`), 'Shift reopened. Nearby aides were notified.'); }}>Remove and reopen</button>}
              </div> : <p className="muted">No caregiver assigned.</p>}
            </div>
            {editable && <div className="section"><h3>{s.aide ? 'Move to another aide' : 'Assign an aide'}</h3>
              <p className="small muted">Sorted by distance from the client. Aides with an overlapping shift can't be assigned.</p>
              {cands.map((c) => <div className="cand" key={c.id}><Avatar u={c} size="sm" />
                <span><b>{fullName(c)}</b><br /><span className="small muted">{c.city}{c.conflict ? ', busy at this time' : ''}</span></span>
                <span className={`d ${(c.distance_mi ?? 99) > radiusMiles ? 'far' : ''}`}>{c.distance_mi ?? '?'} mi</span>
                <button className={`btn sm ${c.conflict ? '' : 'primary'}`} disabled={c.conflict} data-assign={c.id}
                  onClick={() => act(() => post(`/shifts/${id}/assign`, { aide_id: c.id }), 'Caregiver assigned. Both the aide and client were notified.')}>{s.aide ? 'Move here' : 'Assign'}</button></div>)}
              {!cands.length && <p className="muted">No aides within {radiusMiles} miles.</p>}
              <button className="btn ghost sm" onClick={() => setShowAll((x) => !x)}>{showAll ? `Show only aides within ${radiusMiles} miles` : 'Show aides farther away'}</button>
            </div>}
            <div className="section"><h3>Notes for the caregiver</h3><p>{s.notes || <span className="muted">None</span>}</p></div>
            {s.cancel_reason && <div className="section"><h3>Reason given</h3><p>{s.cancel_reason}</p></div>}
            <div className="section"><h3>History</h3><ul className="history">{s.events.map((ev, i) => <li key={i} className={ev.kind}>
              <b>{EVENT[ev.kind] ?? ev.kind}{ev.detail?.via && ev.detail.via !== 'admin' ? ` via ${ev.detail.via}` : ''}</b> {ev.first_name && `by ${ev.first_name} ${ev.last_name}`}<br />
              <span className="muted">{fmtDateTime(ev.created_at)}</span></li>)}</ul></div>
          </div>
          {editable && <div className="dlg-foot">
            <button className="btn danger" onClick={async () => { const r = await confirm({ title: 'Cancel this shift?', body: 'The client and caregiver will be notified. This cannot be undone.', confirm: 'Cancel shift', danger: true, reason: true }); if (r) await act(() => post(`/shifts/${id}/cancel`, r), 'Shift cancelled.'); }}>Cancel shift</button>
            <button className="btn" onClick={() => setEditing(true)}>Change time or details</button>
          </div>}
        </>;
      })()}
    </>}
  </Dialog>;
}
