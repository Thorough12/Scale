// The signed-in user's own profile, photo, password and two-step verification.
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SELF_EDITABLE_FIELDS } from '@swift/shared';
import { api, post } from '../lib/api';
import { Icon } from '../lib/icons';
import { useSession } from '../hooks/session';
import { Avatar, useFail, useToast } from '../components/ui';
import { Topbar } from '../components/Topbar';
import { FIELD_LABELS } from './fields';
import { SmsConsentPanel } from '../components/SmsConsent';

export function Profile() {
  const s = useSession(), me = s.user;
  const qc = useQueryClient(), toast = useToast(), fail = useFail();
  const q = useQuery({ queryKey: ['person', String(me.id)], queryFn: () => api(`/users/${me.id}`) });
  const editable = me.role === 'admin' ? ['phone', 'street', 'unit', 'state'] : SELF_EDITABLE_FIELDS.filter((k) => k !== 'availability' || me.role === 'aide');
  const [phi, setPhi] = useState<Record<string, string> | null>(null);
  const [lang, setLang] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [mfa, setMfa] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState(''), [offPw, setOffPw] = useState('');
  const [photoKey, setPhotoKey] = useState(0);
  if (!q.data) return <Topbar title="My profile" />;
  const values = phi ?? q.data.phi ?? {};

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api(`/users/${me.id}`, { method: 'PUT', body: { preferred_language: lang ?? q.data.preferred_language, phi: values } });
      if (photo) { const fd = new FormData(); fd.append('photo', photo); await api(`/users/${me.id}/photo`, { method: 'POST', form: fd }); setPhotoKey((k) => k + 1); }
      toast('Profile saved.'); await s.refresh(); qc.invalidateQueries({ queryKey: ['person', String(me.id)] });
    } catch (err) { fail(err); }
  };
  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    try { await post('/auth/password', pw); setPw({ current: '', next: '' }); toast('Password changed. Other devices were signed out.'); await s.refresh(); } catch (err) { fail(err); }
  };

  return <>
    <Topbar title={me.role === 'admin' ? 'My account' : 'My profile'} />
    {me.must_change_password && <div className="error-box" role="alert">Choose a new password below before you continue. Your temporary password will stop working.</div>}
    {s.requireMfa && <div className="error-box" role="alert">Your agency requires two-step verification for staff accounts. Set it up below.</div>}
    <div className="cols"><div className="stack">
      <section className="panel"><header><h2>About you</h2></header><form className="body" id="me-form" onSubmit={saveProfile}>
        <div className="photo-edit section"><Avatar key={photoKey} u={{ ...me, has_photo: q.data.has_photo || photoKey > 0 }} size="lg" />
          <label className="field">Your photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            <span className="hint">Helps {me.role === 'client' ? 'caregivers' : 'clients'} recognize you at the door.</span></label></div>
        <div className="form-grid">
          <label className="field">Preferred language<select value={lang ?? q.data.preferred_language} onChange={(e) => setLang(e.target.value)}>
            {Object.entries(s.languages).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
          {editable.map((k) => k === 'availability'
            ? <label key={k} className="field full">{FIELD_LABELS[k]}<textarea value={values[k] ?? ''} onChange={(e) => setPhi({ ...values, [k]: e.target.value })} /></label>
            : <label key={k} className="field">{FIELD_LABELS[k]}<input type={k.includes('phone') ? 'tel' : 'text'} value={values[k] ?? ''} onChange={(e) => setPhi({ ...values, [k]: e.target.value })} /></label>)}
        </div>
        <p className="small muted">To change your name, email, or care details, message the agency.</p>
        <button className="btn primary" type="submit">Save profile</button></form></section>
      {me.role === 'aide' && !me.must_change_password && <SmsConsentPanel />}
    </div><div className="stack">
      <section className="panel"><header><h2>Password</h2></header><form className="body form-grid" id="pw-form" onSubmit={changePw}>
        <label className="field full">Current password<input type="password" name="current" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
        <label className="field full">New password<input type="password" name="next" autoComplete="new-password" required value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <span className="hint">At least 12 characters with upper and lower case letters, a number, and a symbol.</span></label>
        <div className="full"><button className="btn primary" type="submit">Change password</button></div></form></section>
      <section className="panel"><header><h2>Two-step verification</h2><span className={`badge ${me.mfa_enabled ? 'active' : 'plain'}`}>{me.mfa_enabled ? 'On' : 'Off'}</span></header><div className="body">
        {me.mfa_enabled ? <form className="form-grid" onSubmit={async (e) => { e.preventDefault(); try { await post('/auth/mfa/disable', { password: offPw }); toast('Two-step verification is off.'); await s.refresh(); } catch (err) { fail(err); } }}>
          <p className="full">You'll enter a code from your authenticator app each time you sign in.</p>
          <label className="field full">Password to turn off<input type="password" value={offPw} onChange={(e) => setOffPw(e.target.value)} required /></label>
          <div className="full"><button className="btn danger">Turn off</button></div></form>
          : mfa ? <>
            <p>Scan this with your authenticator app, then enter the 6-digit code it shows.</p>
            <img className="qr" src={mfa.qr} width={220} height={220} alt="QR code for your authenticator app" />
            <p className="small muted">Can't scan? Enter this key: <b>{mfa.secret.match(/.{1,4}/g)!.join(' ')}</b></p>
            <form className="form-grid" onSubmit={async (e) => { e.preventDefault(); try { await post('/auth/mfa/enable', { code: code.trim() }); toast('Two-step verification is on.'); setMfa(null); await s.refresh(); } catch (err) { fail(err); } }}>
              <label className="field full">Code<input inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /></label>
              <div className="full"><button className="btn primary">Turn on</button></div></form>
          </> : <>
            <p>Add a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password) when you sign in.{me.role === 'admin' && ' Strongly recommended for agency staff.'}</p>
            <button className="btn" id="mfa-start" onClick={async () => { try { setMfa(await post('/auth/mfa/setup')); } catch (err) { fail(err); } }}><Icon name="shield" /> Set up two-step verification</button>
          </>}
      </div></section>
    </div></div>
  </>;
}
