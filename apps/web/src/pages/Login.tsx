import { useEffect, useState, type FormEvent } from 'react';
import { api, post, setCsrf, DEMO } from '../lib/api';
import { Icon } from '../lib/icons';

type Demo = { password: string; accounts: { role: string; email: string; name: string }[] };

export function Login({ message, mfaStep, onSignedIn }: { message?: string; mfaStep?: boolean; onSignedIn: () => void }) {
  const [step, setStep] = useState<'password' | 'mfa'>(mfaStep ? 'mfa' : 'password');
  const [error, setError] = useState(message ?? '');
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<Demo | null>(null);
  useEffect(() => { api<Demo>('/auth/demo').then(setDemo).catch(() => {}); }, []);
  useEffect(() => {
    if (mfaStep) setCsrf(document.cookie.split('; ').find((c) => /swift_csrf=/.test(c))?.split('=')[1] ?? '');
  }, [mfaStep]);

  const signIn = async (e?: FormEvent, creds = { email, password }) => {
    e?.preventDefault(); setBusy(true); setError('');
    try {
      const r = await post<{ csrf: string; mfaRequired?: boolean }>('/auth/login', creds);
      setCsrf(r.csrf);
      if (r.mfaRequired) setStep('mfa'); else onSignedIn();
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await post('/auth/mfa/verify', { code: code.trim() }); onSignedIn(); }
    catch (err) { setError((err as Error).message); }
    setBusy(false);
  };

  return <div className="login">
    <section className="login-side" aria-hidden="true">
      <div className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} width={32} height={32} alt="" /> Swift</div>
      <div>
        <h1>Every visit covered, even when plans change.</h1>
        <div className="ladder-art">
          <div><span className="dot" /><b>Maria L.</b><span>declined</span><span>1.2 mi</span></div>
          <div className="ring"><span className="dot" /><b>Lin C.</b><span>calling now</span><span>2.9 mi</span></div>
          <div><span className="dot" /><b>Rose P.</b><span>next</span><span>7.2 mi</span></div>
        </div>
        <p>When an aide calls off, Swift alerts every aide within 10 miles and starts phoning them, nearest first, until someone says yes.</p>
      </div>
      <span className="small">Schedules, call-outs, and secure messages for home care agencies.</span>
    </section>
    <section className="login-main"><div className="login-card">
      {step === 'password' ? <>
        <h2>Sign in</h2><p className="muted">Use the email your agency registered for you.</p>
        {DEMO && <div className="demo-banner" role="note"><b>This is a demo with sample data.</b> Open “Try a demo account” below, or sign in with admin@brightwater.care and the password CareTeam!2026. Don't enter real patient information.</div>}
        <form onSubmit={signIn} noValidate>
          {error && <div className="error-box" role="alert">{error}</div>}
          <label className="field">Email<input type="email" name="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="field">Password<input type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button className="btn primary" type="submit" disabled={busy}>Sign in</button>
        </form>
        {!!demo?.accounts.length && <details className="demo"><summary>Try a demo account</summary>
          <p className="small muted">Demo password: {demo.password}</p>
          <ul>{demo.accounts.map((a) => <li key={a.email}><button className="btn" data-email={a.email} onClick={() => { setEmail(a.email); setPassword(demo.password); void signIn(undefined, { email: a.email, password: demo.password }); }}>
            <span>{a.name}</span><span className="muted small">{a.role}</span></button></li>)}</ul></details>}
        <p className="security-note"><Icon name="lock" /><span>Protected health information. Sessions sign out after 15 minutes of inactivity, and every record you open is logged.</span></p>
      </> : <>
        <h2>Enter your code</h2><p className="muted">Open your authenticator app and enter the 6-digit code for Swift.</p>
        <form onSubmit={verify}>
          {error && <div className="error-box" role="alert">{error}</div>}
          <label className="field">Verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <button className="btn primary" type="submit" disabled={busy}>Verify and continue</button>
          <button className="btn ghost" type="button" onClick={async () => { await post('/auth/logout').catch(() => {}); setError(''); setStep('password'); }}>Use a different account</button>
        </form>
      </>}
    </div></section>
  </div>;
}
