// Open shifts within the dispatch radius of the aide's home, closest first.
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Shift } from '@hearth/shared';
import { api, post } from '../lib/api';
import { fmtDay, fmtRange, hours } from '../lib/format';
import { useSession } from '../hooks/session';
import { useFail, useToast } from '../components/ui';
import { Topbar } from '../components/Topbar';

export function OpenShifts() {
  const { radiusMiles } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate(), qc = useQueryClient(), toast = useToast(), fail = useFail();
  const q = useQuery({ queryKey: ['open'], queryFn: () => api<Shift[]>('/shifts/open') });
  const hl = params.get('shift');
  useEffect(() => { if (hl && q.data) document.getElementById(`open-${hl}`)?.scrollIntoView({ block: 'center' }); }, [hl, q.data]);
  const claim = async (id: number) => {
    try { await post(`/shifts/${id}/claim`); toast("It's yours. The shift is on your schedule."); qc.invalidateQueries({ queryKey: ['shifts'] }); navigate(`/schedule?shift=${id}`); }
    catch (e) { fail(e); q.refetch(); }
  };
  const list = [...(q.data ?? [])].sort((a, b) => (a.distance_mi ?? 0) - (b.distance_mi ?? 0));
  return <>
    <Topbar title="Open shifts" sub={`Within ${radiusMiles} miles of your home, closest first`} />
    {list.length ? <div className="open-grid">{list.map((s) => <article key={s.id} id={`open-${s.id}`} className={`open-card ${String(s.id) === hl ? 'hl' : ''}`}>
      <div className="dist">{s.distance_mi} <small>miles away</small></div>
      <div><div className="when">{fmtDay(s.start_at)}</div><div>{fmtRange(s)}, {hours(s)} hours</div></div>
      <div className="muted">{s.care_type} for {s.client.first_name} {s.client.last_name} in {s.client.city}</div>
      {s.conflict ? <button className="btn" disabled>You're busy at this time</button> : <button className="btn primary" data-claim={s.id} onClick={() => claim(s.id)}>Take this shift</button>}
    </article>)}</div>
      : <div className="panel empty"><b>{q.isLoading ? 'Loading…' : 'No open shifts near you right now'}</b>{!q.isLoading && `When an aide calls off or a new client starts within ${radiusMiles} miles, you'll get a notification here and by text.`}</div>}
    <p className="small muted">Client names and addresses are shared in full once you're assigned.</p>
  </>;
}
