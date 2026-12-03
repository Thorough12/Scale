// Aide "My shifts" and client "My care": upcoming visits by day, with call-off / cancel and messaging.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Shift } from '@hearth/shared';
import { api, post } from '../lib/api';
import { Icon } from '../lib/icons';
import { addDays, dayKey, fmtDay, fmtLongDay, fmtRange, fmtTime, fullName, hours, startOfDay } from '../lib/format';
import { useSession } from '../hooks/session';
import { Avatar, StatusBadge, useConfirm, useFail, useToast } from '../components/ui';
import { Topbar } from '../components/Topbar';
import { ShiftForm } from './admin/ShiftForm';
import { Compose } from './Mailbox';

export function Agenda() {
  const { user: me, radiusMiles } = useSession();
  const isAide = me.role === 'aide';
  const [params] = useSearchParams();
  const qc = useQueryClient(), toast = useToast(), fail = useFail(), confirm = useConfirm();
  const [requesting, setRequesting] = useState(false), [writeTo, setWriteTo] = useState<number | null>(null);
  const from = addDays(startOfDay(new Date()), -7), to = addDays(startOfDay(new Date()), 28);
  const q = useQuery({ queryKey: ['shifts', 'agenda'], queryFn: () => api<Shift[]>(`/shifts?from=${from.toISOString()}&to=${to.toISOString()}`) });
  const hl = params.get('shift');
  useEffect(() => { if (hl && q.data) document.getElementById(`visit-${hl}`)?.scrollIntoView({ block: 'center' }); }, [hl, q.data]);

  const now = new Date();
  const all = q.data ?? [];
  const upcoming = all.filter((s) => new Date(s.end_at) >= now);
  const past = all.filter((s) => new Date(s.end_at) < now && s.status !== 'cancelled').slice(-5).reverse();
  const groups = new Map<string, Shift[]>();
  for (const s of upcoming) groups.set(dayKey(s.start_at), [...(groups.get(dayKey(s.start_at)) ?? []), s]);
  const next = upcoming.find((s) => s.status === 'scheduled');
  const todayK = dayKey(now), tomorrowK = dayKey(addDays(now, 1));

  const cancel = async (s: Shift) => {
    const r = isAide
      ? await confirm({ title: 'Call off this shift?', danger: true, confirm: 'Call off shift', reason: true, reasonLabel: 'Reason for the agency',
        body: `${fullName(s.client)}, ${fmtDay(s.start_at)} ${fmtRange(s)}. The agency and client are told right away, and we'll start calling aides within ${radiusMiles} miles to cover it.` })
      : await confirm({ title: s.status === 'requested' ? 'Withdraw this request?' : 'Cancel this visit?', danger: true, confirm: s.status === 'requested' ? 'Withdraw request' : 'Cancel visit', reason: true,
        body: `${fmtLongDay(s.start_at)}, ${fmtRange(s)}. ${s.aide ? `${s.aide.first_name} and the agency will be notified.` : 'The agency will be notified.'}` });
    if (!r) return;
    try {
      const x = await post(`/shifts/${s.id}/cancel`, r);
      toast(isAide ? `Called off. ${x.notified} nearby aides were alerted and calls have started.` : 'Cancelled. The agency was notified.');
      qc.invalidateQueries({ queryKey: ['shifts'] });
    } catch (e) { fail(e); }
  };

  const Visit = ({ s }: { s: Shift }) => {
    const other = isAide ? s.client : s.aide;
    const canAct = ['scheduled', 'open', 'requested'].includes(s.status) && new Date(s.start_at) > now;
    const done = new Date(s.end_at) < now;
    return <article className={`visit ${s.status}`} id={`visit-${s.id}`}>
      <div className="time">{fmtTime(s.start_at)}<span>{done ? fmtDay(s.start_at) : `until ${fmtTime(s.end_at)}`}, {hours(s)} h</span></div>
      <div className="who">{other && <Avatar u={other} />}<div>
        <b>{isAide ? <Link to={`/person/${s.client.id}`}>{fullName(s.client)}</Link> : other ? fullName(other) : s.status === 'requested' ? 'Waiting for agency approval' : s.status === 'open' ? 'Finding your caregiver' : 'No caregiver'}</b>
        <span className="muted small">{s.care_type}{isAide ? `, ${s.client.city}` : ''}</span> {s.status !== 'scheduled' && <StatusBadge status={s.status} />}</div></div>
      <div className="actions">
        {other && s.status === 'scheduled' && <button className="btn sm" onClick={() => setWriteTo(other.id)}><Icon name="mail" /> Message</button>}
        {canAct && <button className="btn sm danger" data-cancel={s.id} onClick={() => cancel(s)}>{isAide ? 'Call off' : s.status === 'requested' ? 'Withdraw request' : 'Cancel visit'}</button>}
      </div>
      {s.notes && <div className="notes">{s.notes}</div>}
    </article>;
  };

  return <>
    <Topbar title={isAide ? 'My shifts' : 'My care'}
      sub={next ? `Next: ${fmtDay(next.start_at)} at ${fmtTime(next.start_at)}${isAide ? ` with ${fullName(next.client)}` : next.aide ? ` with ${next.aide.first_name}` : ''}` : 'Nothing scheduled yet'}
      actions={isAide ? <Link className="btn warn" to="/open-shifts"><Icon name="open" /> See open shifts</Link> : <button className="btn primary" id="req" onClick={() => setRequesting(true)}><Icon name="plus" /> Request care</button>} />
    <div className="agenda">
      {groups.size ? [...groups].map(([k, list]) => <section className="day" key={k}>
        <h2>{k === todayK ? 'Today' : k === tomorrowK ? 'Tomorrow' : fmtLongDay(list[0]!.start_at)} {(k === todayK || k === tomorrowK) && <span>{fmtDay(list[0]!.start_at)}</span>}</h2>
        {list.map((s) => <Visit key={s.id} s={s} />)}</section>)
        : <div className="panel empty"><b>{q.isLoading ? 'Loading…' : `No upcoming ${isAide ? 'shifts' : 'visits'}`}</b>
          {!q.isLoading && (isAide ? 'Pick up an open shift near you, or check back after the agency posts your schedule.' : 'Request a visit and the agency will match you with a caregiver.')}</div>}
      {!!past.length && <section className="day"><h2>Recent</h2>{past.map((s) => <Visit key={s.id} s={s} />)}</section>}
    </div>
    {requesting && <ShiftForm onClose={() => setRequesting(false)} />}
    {writeTo && <Compose to={writeTo} onClose={() => setWriteTo(null)} />}
  </>;
}
