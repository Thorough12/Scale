// Boot, sign-in gate, navigation shell and role-based routes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, setCsrf, post, DEMO } from './lib/api';
import { Icon, type IconName } from './lib/icons';
import { fullName, ROLE_LABEL } from './lib/format';
import { SessionCtx, useSession, type Session } from './hooks/session';
import { useLive } from './hooks/useLive';
import { useIdle } from './hooks/useIdle';
import { Avatar, Dialog, DialogHead, useToast } from './components/ui';
import { IncomingCallDialog } from './components/IncomingCall';
import { SmsConsentFields, useSaveSmsConsent } from './components/SmsConsent';
import { Login } from './pages/Login';
import { Today } from './pages/admin/Today';
import { Schedule } from './pages/admin/Schedule';
import { People } from './pages/admin/People';
import { AccessLog } from './pages/admin/AccessLog';
import { PersonPage } from './pages/Person';
import { Agenda } from './pages/Agenda';
import { OpenShifts } from './pages/OpenShifts';
import { Mailbox } from './pages/Mailbox';
import { Profile } from './pages/Profile';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [state, setState] = useState<{ loading: boolean; message?: string; mfa?: boolean }>({ loading: true });
  const qc = useQueryClient();
  const navigate = useNavigate();

  const signOut = useCallback(async (message?: string) => {
    await post('/auth/logout').catch(() => {});
    qc.clear(); setSession(null); setState({ loading: false, message });
  }, [qc]);

  const boot = useCallback(async (message?: string) => {
    try {
      const me = await api('/auth/me');
      setCsrf(me.csrf);
      const langs = await api('/translate/languages');
      setSession({ ...me, languages: langs.languages, translateEnabled: langs.enabled, refresh: () => boot(), signOut });
      setState({ loading: false });
    } catch (e) {
      setSession(null);
      setState({ loading: false, message, mfa: (e as ApiError).data?.mfaPending });
    }
  }, [signOut]);

  useEffect(() => { void boot(); }, [boot]);
  useEffect(() => {
    const h = (e: Event) => { if (session) { qc.clear(); setSession(null); setState({ loading: false, message: (e as CustomEvent).detail }); } };
    window.addEventListener('swift:signed-out', h);
    return () => window.removeEventListener('swift:signed-out', h);
  }, [session, qc]);

  if (state.loading) return <div className="full-center">Loading…</div>;
  // In the demo, switching people should start on the new person's home page.
  if (!session) return <Login message={state.message} mfaStep={state.mfa} onSignedIn={() => { if (DEMO) navigate('/'); void boot(); }} />;
  return <SessionCtx.Provider value={session}><Shell /></SessionCtx.Provider>;
}

const NAV: Record<string, [string, string, IconName][]> = {
  admin: [['/today', 'Today', 'today'], ['/schedule', 'Schedule', 'calendar'], ['/people/client', 'Clients', 'client'], ['/people/aide', 'Aides', 'aide'],
    ['/mailbox', 'Mailbox', 'mail'], ['/audit', 'Access log', 'audit'], ['/profile', 'My account', 'user']],
  aide: [['/schedule', 'My shifts', 'calendar'], ['/open-shifts', 'Open shifts', 'open'], ['/mailbox', 'Mailbox', 'mail'], ['/profile', 'My profile', 'user']],
  client: [['/schedule', 'My care', 'calendar'], ['/mailbox', 'Mailbox', 'mail'], ['/profile', 'My profile', 'user']],
};

function Shell() {
  const s = useSession(), me = s.user;
  const [menu, setMenu] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const live = useLive();
  const timeout = useCallback(() => void s.signOut('You were signed out after a period of inactivity.'), [s]);
  const idle = useIdle(s.idleMinutes, timeout);
  const unread = useQuery({ queryKey: ['unread'], queryFn: () => api('/messages/unread-count', { background: true }), refetchInterval: 60_000 });
  const open = useQuery({ queryKey: ['open', 'count'], queryFn: () => api<any[]>('/shifts/open', { background: true }), enabled: me.role === 'aide' });
  const openCount = open.data?.filter((x) => !x.conflict).length ?? 0;

  const prompted = useRef(false);
  useEffect(() => {
    if (me.must_change_password && !prompted.current) { prompted.current = true; navigate('/profile'); toast('Set a new password to finish setting up your account.', 'warn'); }
  }, [me.must_change_password, navigate, toast]);

  const home = me.role === 'admin' ? '/today' : '/schedule';
  return <div className="shell">
    <aside className={`rail ${menu ? 'open' : ''}`} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setMenu(false); }}>
      <div className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} width={28} height={28} alt="" /> Swift</div>
      <div className="agency">{s.agency.name}</div>
      <nav aria-label="Main">{NAV[me.role]!.map(([to, label, ic]) => <NavLink key={to} to={to} aria-current={undefined}>
        {({ isActive }) => <span className="navlink" data-active={isActive}><Icon name={ic} /><span>{label}</span>
          {to === '/mailbox' && !!unread.data?.count && <span className="count">{unread.data.count}</span>}
          {to === '/open-shifts' && !!openCount && <span className="count">{openCount}</span>}</span>}
      </NavLink>)}</nav>
      <div className="me"><Avatar u={me} size="sm" /><div className="who"><b>{fullName(me)}</b><span>{ROLE_LABEL[me.role]}</span></div>
        <button className="btn ghost sm" onClick={() => s.signOut('You signed out.')} aria-label="Sign out" title="Sign out"><Icon name="out" /></button></div>
    </aside>
    <div>
      <div className="mobile-bar"><button className="btn ghost sm" onClick={() => setMenu((m) => !m)} aria-label="Open menu"><Icon name="menu" /></button><b>Swift</b></div>
      <main id="main" tabIndex={-1}>
        {DEMO && <div className="demo-banner" role="note"><b>Demo with sample data.</b> Everything resets when you reload. Don't enter real patient information.</div>}
        <Routes>
          <Route path="/" element={<Navigate to={home} replace />} />
          <Route path="/schedule" element={me.role === 'admin' ? <Schedule /> : <Agenda />} />
          <Route path="/mailbox" element={<Mailbox />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/person/:id" element={<PersonPage />} />
          {me.role === 'admin' && <>
            <Route path="/today" element={<Today />} />
            <Route path="/people/:role" element={<People />} />
            <Route path="/audit" element={<AccessLog />} />
          </>}
          {me.role === 'aide' && <Route path="/open-shifts" element={<OpenShifts />} />}
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </main>
    </div>
    {me.role === 'aide' && !me.must_change_password && me.sms_consent == null && <SmsConsentPrompt />}
    {live.call && live.call.attemptId !== live.endedCall && <IncomingCallDialog call={live.call} onDone={live.clearCall} />}
    {idle.warning && <Dialog label="Still there?" onClose={idle.stay}>
      <DialogHead title="Still there?" onClose={idle.stay} />
      <div className="dlg-body"><p>For privacy, you'll be signed out in about a minute because there's been no activity.</p></div>
      <div className="dlg-foot"><button className="btn" onClick={() => s.signOut('You signed out.')}>Sign out now</button><button className="btn primary" onClick={idle.stay}>Stay signed in</button></div>
    </Dialog>}
  </div>;
}

/** Asked once when an aide joins (right after they set their own password). Either answer is recorded. */
function SmsConsentPrompt() {
  const [checked, setChecked] = useState(false);
  const save = useSaveSmsConsent();
  const answer = (v: boolean) => void save(v);
  return <Dialog label="Text alerts" onClose={() => answer(false)} dismissable={false}>
    <DialogHead title="Get shift alerts by text?" onClose={() => answer(false)} />
    <div className="dlg-body"><SmsConsentFields checked={checked} onChange={setChecked} /></div>
    <div className="dlg-foot"><button className="btn" onClick={() => answer(false)}>No thanks</button>
      <button className="btn primary" disabled={!checked} onClick={() => answer(true)}>Turn on text alerts</button></div>
  </Dialog>;
}
