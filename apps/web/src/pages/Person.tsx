// A person's record. Agency staff see everything and can manage the account; aides and clients see the minimum necessary.
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Shift } from '@hearth/shared';
import { api, post } from '../lib/api';
import { Icon } from '../lib/icons';
import { addDays, ago, fmtDay, fmtRange, fullName, ROLE_LABEL, startOfDay } from '../lib/format';
import { useSession } from '../hooks/session';
import { Avatar, Empty, StatusBadge, useConfirm, useFail, useToast } from '../components/ui';
import { Topbar } from '../components/Topbar';
import { FIELD_LABELS, SECTIONS } from './fields';
import { PersonForm, TempPassword, type PersonRecord } from './PersonForm';
import { ShiftDrawer } from './admin/ShiftDrawer';
import { Compose } from './Mailbox';

type Full = PersonRecord & { id: number; status: string; has_photo: boolean; locked?: boolean; mfa_enabled?: boolean; last_login_at?: string | null; created_at?: string };

export function PersonPage() {
  const { id } = useParams();
  const { user: me, languages } = useSession();
  const admin = me.role === 'admin';
  const navigate = useNavigate(), qc = useQueryClient(), toast = useToast(), fail = useFail(), confirm = useConfirm();
  const [editing, setEditing] = useState(false), [writing, setWriting] = useState(false);
  const [drawer, setDrawer] = useState<number | null>(null), [temp, setTemp] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['person', id], queryFn: () => api<Full>(`/users/${id}`) });
  const u = q.data;
  const upcoming = useQuery({ queryKey: ['shifts', 'person', id], enabled: admin && !!u && u.role !== 'admin',
    queryFn: () => api<Shift[]>(`/shifts?${u!.role === 'aide' ? 'aideId' : 'clientId'}=${id}&from=${startOfDay(new Date()).toISOString()}&to=${addDays(new Date(), 30).toISOString()}`) });
  if (!u) return <><Topbar title="" /><Empty>{q.error ? (q.error as Error).message : 'Loading…'}</Empty></>;
  const phi = u.phi ?? {};

  const account = async (a: string) => {
    try {
      if (a === 'reset') {
        if (!await confirm({ title: `Reset ${u.first_name}'s password?`, body: 'They will be signed out everywhere and must choose a new password at next sign-in.', confirm: 'Reset password' })) return;
        setTemp((await post(`/users/${u.id}/reset-password`)).tempPassword); return;
      }
      if (a === 'delete') {
        const ok = await confirm({ title: `Delete ${fullName(u as any)}'s account?`, danger: true, confirm: 'Delete account',
          body: u.role === 'aide' ? 'They lose access right away. Their upcoming shifts reopen and nearby aides are notified. Past visit records are kept for the required retention period.'
            : 'They lose access right away and upcoming visits are cancelled. Past care records are kept for the required retention period.' });
        if (!ok) return;
        const r = await api(`/users/${u.id}`, { method: 'DELETE' });
        toast(r.releasedShifts ? `Account deleted. ${r.releasedShifts} shifts reopened.` : 'Account deleted.');
        qc.invalidateQueries({ queryKey: ['people'] }); navigate(`/people/${u.role}`); return;
      }
      await post(`/users/${u.id}/status`, { action: a });
      toast(({ disable: 'Sign-in disabled.', enable: 'Sign-in enabled.', unlock: 'Account unlocked.' } as Record<string, string>)[a]!);
      q.refetch();
    } catch (e) { fail(e); }
  };

  return <>
    <Topbar title="" />
    <div className="person-head"><Avatar u={u as any} size="lg" />
      <div className="grow"><h1>{u.first_name} {u.last_name}</h1>
        <span className="badge plain">{ROLE_LABEL[u.role]}</span>{' '}
        {u.status !== 'active' && <span className="badge disabled">{u.status === 'deleted' ? 'Deleted' : 'Disabled'}</span>}{' '}
        {u.locked && <span className="badge locked">Locked after failed sign-ins</span>}{' '}
        <span className="badge plain">Prefers {languages[u.preferred_language ?? 'en']}</span>{' '}
        {u.city && <span className="badge plain">{u.city} {u.zip}</span>}
        {u.email && <p className="muted small">{u.email} · {u.last_login_at ? `last signed in ${ago(u.last_login_at)}` : 'has not signed in yet'}
          {u.lat == null && u.role !== 'admin' ? " · location unknown, so dispatch distance can't be calculated" : ''}</p>}
      </div>
      <div className="actions">
        {me.id !== u.id && <button className="btn" onClick={() => setWriting(true)}><Icon name="mail" /> Message</button>}
        {admin && u.status !== 'deleted' && <button className="btn primary" onClick={() => setEditing(true)}>Edit</button>}
      </div>
    </div>
    <div className="cols"><div className="stack">
      {(SECTIONS[u.role] ?? []).filter(([, keys]) => keys.some((k) => phi[k] !== undefined)).map(([title, keys]) => <section className="panel" key={title}><header><h2>{title}</h2></header>
        <div className="body"><dl className="facts">{keys.filter((k) => phi[k] !== undefined).map((k) => <div key={k} style={{ display: 'contents' }}>
          <dt>{FIELD_LABELS[k]}</dt><dd className={phi[k] ? '' : 'none'}>{phi[k] || 'Not recorded'}</dd></div>)}</dl></div></section>)}
      {!u.phi && <div className="panel empty">Details are shared only with the agency and caregivers assigned to this person.</div>}
    </div><div className="stack">
      {admin && u.role !== 'admin' && <section className="panel"><header><h2>Next 30 days</h2><span className="badge plain">{upcoming.data?.filter((s) => s.status === 'scheduled').length ?? 0} scheduled</span></header>
        {upcoming.data?.length ? <ul className="rows">{upcoming.data.slice(0, 20).map((s) => <li key={s.id} className="clickable" onClick={() => setDrawer(s.id)}>
          <div className="when">{fmtDay(s.start_at)}<div className="meta">{fmtRange(s)}</div></div>
          <div className="grow">{u.role === 'aide' ? fullName(s.client) : s.aide ? fullName(s.aide) : 'No caregiver yet'}<div className="meta">{s.care_type}</div></div>
          <StatusBadge status={s.status} /></li>)}</ul> : <Empty>Nothing scheduled.</Empty>}</section>}
      {admin && u.status !== 'deleted' && u.id !== me.id && <section className="panel"><header><h2>Account</h2></header><div className="body">
        <div className="tools">
          <button className="btn sm" onClick={() => account('reset')}>Reset password</button>
          {u.locked && <button className="btn sm" onClick={() => account('unlock')}>Unlock sign-in</button>}
          {u.status === 'active' ? <button className="btn sm" onClick={() => account('disable')}>Disable sign-in</button> : <button className="btn sm" onClick={() => account('enable')}>Enable sign-in</button>}
          <button className="btn sm danger" onClick={() => account('delete')}>Delete account</button>
        </div>
        <p className="small muted">Two-step verification: {u.mfa_enabled ? 'on' : 'off'}. Account created {u.created_at && new Date(u.created_at).toLocaleDateString()}.</p></div></section>}
    </div></div>
    {editing && <PersonForm person={u} onClose={() => { setEditing(false); q.refetch(); }} />}
    {writing && <Compose to={u.id} onClose={() => setWriting(false)} />}
    {drawer && <ShiftDrawer id={drawer} onClose={() => setDrawer(null)} />}
    {temp && <TempPassword name={u.first_name ?? ''} pw={temp} onClose={() => setTemp(null)} />}
  </>;
}
