// Weekly coverage board: rows are aides (or clients), columns are days, chips are shifts.
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Campaign, Shift } from '@hearth/shared';
import { api } from '../../lib/api';
import { Icon } from '../../lib/icons';
import { addDays, dayKey, fmtDay, fmtRange, fullName, mondayOf, shortTime, STATUS_LABEL } from '../../lib/format';
import { Avatar } from '../../components/ui';
import { Topbar } from '../../components/Topbar';
import { ShiftDrawer } from './ShiftDrawer';
import { ShiftForm } from './ShiftForm';

type Person = { id: number; first_name: string; last_name: string; city: string | null; status: string; has_photo: boolean };

export function Schedule() {
  const [params, setParams] = useSearchParams();
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const [mode, setMode] = useState<'aide' | 'client'>('aide');
  const [hideCancelled, setHideCancelled] = useState(true);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const drawer = Number(params.get('shift')) || null;
  const from = week, to = addDays(week, 7);
  const shifts = useQuery({ queryKey: ['shifts', 'board', from.toISOString(), hideCancelled], queryFn: () => api<Shift[]>(`/shifts?from=${from.toISOString()}&to=${to.toISOString()}${hideCancelled ? '&hideCancelled=1' : ''}`) });
  const people = useQuery({ queryKey: ['people', mode], queryFn: () => api<Person[]>(`/users?role=${mode}`) });
  const camps = useQuery({ queryKey: ['campaigns'], queryFn: () => api<Campaign[]>('/shifts/campaigns/active') });
  const calling = new Set(camps.data?.filter((c) => c.status === 'active').map((c) => c.shift_id));
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  const today = dayKey(new Date());

  const byKey = useMemo(() => {
    const m = new Map<string, Shift[]>();
    for (const s of shifts.data ?? []) {
      const owner = mode === 'aide' ? (s.aide?.id ?? 'open') : s.client.id;
      const k = `${owner}|${dayKey(s.start_at)}`; m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  }, [shifts.data, mode]);
  const rows = (people.data ?? []).filter((p) => p.status === 'active' && (!q || fullName(p).toLowerCase().includes(q.toLowerCase())));
  const openCount = shifts.data?.filter((s) => s.status === 'open' || s.status === 'requested').length ?? 0;
  const open = (id: number) => setParams({ shift: String(id) });

  const Chip = ({ s }: { s: Shift }) => {
    const label = mode === 'aide' ? fullName(s.client) : s.aide ? fullName(s.aide) : s.status === 'requested' ? 'Requested' : 'Needs coverage';
    return <button className={`chip ${s.status} ${calling.has(s.id) ? 'calling' : ''}`} onClick={() => open(s.id)} aria-label={`${label}, ${fmtDay(s.start_at)} ${fmtRange(s)}, ${STATUS_LABEL[s.status]}`}>
      <b>{shortTime(s.start_at)}–{shortTime(s.end_at)}</b>{label}
      {s.status === 'open' && mode === 'aide' && <><br /><span className="small">{calling.has(s.id) ? 'Calling aides…' : s.care_type}</span></>}
    </button>;
  };
  const label = `${from.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${addDays(from, 6).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;

  return <>
    <Topbar title="Schedule" sub={`${shifts.data?.filter((s) => s.status === 'scheduled').length ?? 0} covered visits, ${openCount} need attention`}
      actions={<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" /> New shift</button>} />
    <div className="toolbar">
      <button className="btn sm" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week"><Icon name="left" /></button>
      <button className="btn sm" onClick={() => setWeek(mondayOf(new Date()))}>This week</button>
      <button className="btn sm" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week"><Icon name="right" /></button>
      <span className="week-label">{label}</span>
      <span className="spacer" />
      <input type="search" placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter rows by name" />
      <label className="small"><input type="checkbox" checked={hideCancelled} onChange={(e) => setHideCancelled(e.target.checked)} /> Hide cancelled</label>
      <div className="seg" role="group" aria-label="Group rows by">
        <button aria-pressed={mode === 'aide'} onClick={() => setMode('aide')}>By aide</button>
        <button aria-pressed={mode === 'client'} onClick={() => setMode('client')}>By client</button>
      </div>
    </div>
    <div className="board"><div className="board-grid">
      <div className="dayhead" />
      {days.map((d) => <div key={+d} className={`dayhead ${dayKey(d) === today ? 'today' : ''}`}>{d.toLocaleDateString([], { weekday: 'short' })}<span>{d.toLocaleDateString([], { month: 'short', day: 'numeric' })}</span></div>)}
      {mode === 'aide' && <>
        <div className="who open-row">Open shifts<small>&nbsp;{openCount}</small></div>
        {days.map((d) => <div key={+d} className={`cell open-row ${dayKey(d) === today ? 'today' : ''}`}>{(byKey.get(`open|${dayKey(d)}`) ?? []).map((s) => <Chip key={s.id} s={s} />)}</div>)}
      </>}
      {rows.map((p) => <Row key={p.id} p={p} days={days} today={today} cell={(d) => (byKey.get(`${p.id}|${dayKey(d)}`) ?? []).map((s) => <Chip key={s.id} s={s} />)} />)}
    </div></div>
    <div className="legend"><span className="badge scheduled">Covered</span><span className="badge open">Needs coverage</span><span className="badge requested">Requested by client</span><span className="badge cancelled">Cancelled</span></div>
    {drawer && <ShiftDrawer id={drawer} onClose={() => setParams({})} />}
    {creating && <ShiftForm onClose={() => setCreating(false)} />}
  </>;
}

function Row({ p, days, today, cell }: { p: Person; days: Date[]; today: string; cell: (d: Date) => React.ReactNode }) {
  return <>
    <div className="who"><Avatar u={p} size="sm" /><Link to={`/person/${p.id}`}>{fullName(p)}<small>{p.city}</small></Link></div>
    {days.map((d) => <div key={+d} className={`cell ${dayKey(d) === today ? 'today' : ''}`}>{cell(d)}</div>)}
  </>;
}
