// Agency home: coverage at a glance, live call-outs, client requests, open shifts, today's visits.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Campaign, Shift } from '@hearth/shared';
import { api, post } from '../../lib/api';
import { Icon } from '../../lib/icons';
import { addDays, fmtDay, fmtLongDay, fmtRange, fmtTime, fullName, hours, startOfDay } from '../../lib/format';
import { useSession } from '../../hooks/session';
import { Avatar, Empty, StatusBadge, useConfirm, useFail, useToast } from '../../components/ui';
import { Topbar } from '../../components/Topbar';
import { CampaignLadder } from '../../components/CampaignLadder';
import { ShiftDrawer } from './ShiftDrawer';
import { ShiftForm } from './ShiftForm';

type Dash = { today: number; openWeek: number; requests: number; callingNow: number; hoursWeek: number };

export function Today() {
  const { user } = useSession();
  const qc = useQueryClient(), toast = useToast(), fail = useFail(), confirm = useConfirm();
  const [drawer, setDrawer] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const t0 = startOfDay(new Date());
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard') });
  const camps = useQuery({ queryKey: ['campaigns'], queryFn: () => api<Campaign[]>('/shifts/campaigns/active') });
  const reqs = useQuery({ queryKey: ['requests'], queryFn: () => api<Shift[]>('/shifts/requests') });
  const open = useQuery({ queryKey: ['open'], queryFn: () => api<Shift[]>('/shifts/open') });
  const todays = useQuery({ queryKey: ['shifts', 'today'], queryFn: () => api<Shift[]>(`/shifts?from=${t0.toISOString()}&to=${addDays(t0, 1).toISOString()}&hideCancelled=1`) });
  const refresh = () => ['dashboard', 'campaigns', 'requests', 'open', 'shifts'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const h = new Date().getHours();
  const live = camps.data?.filter((c) => c.status === 'active') ?? [];
  const d = dash.data;

  return <>
    <Topbar title={`Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}, ${user.first_name}`} sub={fmtLongDay(new Date())}
      actions={<button className="btn primary" id="new-shift" onClick={() => setCreating(true)}><Icon name="plus" /> New shift</button>} />
    <div className="stats">
      <div className="stat"><b>{d?.today ?? '–'}</b><span>visits today</span></div>
      <div className={`stat ${d?.openWeek ? 'alert' : ''}`}><b>{d?.openWeek ?? '–'}</b><span>open shifts in the next 7 days</span></div>
      <div className={`stat ${live.length ? 'calling' : ''}`}><b>{live.length}</b><span>call-outs in progress</span></div>
      <div className="stat"><b>{d?.hoursWeek ?? '–'}</b><span>care hours scheduled this week</span></div>
    </div>
    <div className="cols">
      <div className="stack">
        {!!camps.data?.length && <section className="panel"><header><h2>Call-outs</h2><span className="muted small">Last 6 hours</span></header>
          {camps.data.map((c) => <CampaignLadder key={c.id} c={c} withShift onOpen={() => setDrawer(c.shift_id)}
            onStop={async () => { try { await post(`/shifts/${c.shift_id}/stop-calls`); toast('Calls stopped.'); refresh(); } catch (e) { fail(e); } }} />)}</section>}
        <section className="panel"><header><h2>Care requests from clients</h2><span className="badge requested">{reqs.data?.length ?? 0}</span></header>
          {reqs.data?.length ? <ul className="rows">{reqs.data.map((s) => <li key={s.id}>
            <Avatar u={s.client} /><div className="grow"><div className="title">{fullName(s.client)}</div>
              <div className="meta">{s.care_type}, {fmtDay(s.start_at)} {fmtRange(s)}{s.notes ? ` — ${s.notes}` : ''}</div></div>
            <div className="actions">
              <button className="btn sm" onClick={async () => { const r = await confirm({ title: 'Decline this request?', body: 'The client will be told it could not be scheduled.', confirm: 'Decline request', danger: true, reason: true, reasonLabel: 'Message to the client (optional)' }); if (!r) return; try { await post(`/shifts/${s.id}/decline`, r); toast('Request declined.'); refresh(); } catch (e) { fail(e); } }}>Decline</button>
              <button className="btn sm primary" onClick={async () => { try { await post(`/shifts/${s.id}/approve`); toast('Approved. Nearby aides were notified.'); refresh(); setDrawer(s.id); } catch (e) { fail(e); } }}>Approve</button>
            </div></li>)}</ul> : <Empty>No requests waiting. New requests from clients show up here.</Empty>}
        </section>
        <section className="panel"><header><h2>Open shifts</h2><span className="badge open">{open.data?.length ?? 0}</span></header>
          {open.data?.length ? <ul className="rows">{open.data.slice(0, 12).map((s) => <li key={s.id} className="clickable" tabIndex={0} onClick={() => setDrawer(s.id)} onKeyDown={(e) => e.key === 'Enter' && setDrawer(s.id)}>
            <div className="when">{fmtDay(s.start_at)}<div className="meta">{fmtRange(s)}</div></div>
            <div className="grow"><div className="title">{fullName(s.client)}</div><div className="meta">{s.care_type}, {s.client.city}</div></div>
            {live.some((c) => c.shift_id === s.id) ? <span className="badge open">Calling aides</span> : <span className="btn sm warn">Find an aide</span>}</li>)}</ul>
            : <Empty title="Every shift is covered">Open shifts appear here when an aide calls off or you post a new one.</Empty>}
        </section>
      </div>
      <section className="panel"><header><h2>Today's visits</h2></header>
        {todays.data?.length ? <ul className="rows">{todays.data.map((s) => <li key={s.id} className="clickable" tabIndex={0} onClick={() => setDrawer(s.id)} onKeyDown={(e) => e.key === 'Enter' && setDrawer(s.id)}>
          <div className="when">{fmtTime(s.start_at)}<div className="meta">{hours(s)} h</div></div>
          <div className="grow"><div className="title">{fullName(s.client)}</div><div className="meta">{s.aide ? `with ${fullName(s.aide)}` : 'No caregiver yet'}</div></div>
          <StatusBadge status={s.status} /></li>)}</ul> : <Empty>No visits scheduled today.</Empty>}
      </section>
    </div>
    {drawer && <ShiftDrawer id={drawer} onClose={() => setDrawer(null)} />}
    {creating && <ShiftForm onClose={() => setCreating(false)} />}
  </>;
}
