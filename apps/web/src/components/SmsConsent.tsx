// Text-alert opt-in. The box starts unchecked and is separate from everything else, as carriers require.
import { useState } from 'react';
import { SMS_CONSENT_VERSION, smsConsentText } from '@swift/shared';
import { post } from '../lib/api';
import { useSession } from '../hooks/session';
import { useFail, useToast } from './ui';

export function SmsConsentFields({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const s = useSession();
  return <>
    <p>Get a text when a shift near you needs coverage, so you can claim it first. Texts never include client names or details.</p>
    <label className="consent">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{smsConsentText(s.agency.name)}</span>
    </label>
    <p className="small muted">Read the <a href="/api/legal/sms-terms" target="_blank" rel="noreferrer">text alert terms</a> and
      {' '}<a href="/api/legal/privacy" target="_blank" rel="noreferrer">privacy policy</a>. You can change this any time in My profile.</p>
  </>;
}

export function useSaveSmsConsent() {
  const s = useSession(), toast = useToast(), fail = useFail();
  return async (consent: boolean) => {
    try {
      await post('/auth/sms-consent', { consent, version: SMS_CONSENT_VERSION });
      toast(consent ? 'Text alerts are on.' : 'Text alerts are off. You will still see alerts in the app.');
      await s.refresh();
      return true;
    } catch (err) { fail(err); return false; }
  };
}

/** Profile panel for changing the choice later. */
export function SmsConsentPanel() {
  const s = useSession(), me = s.user;
  const [checked, setChecked] = useState(me.sms_consent === 'granted');
  const save = useSaveSmsConsent();
  const on = me.sms_consent === 'granted';
  return <section className="panel"><header><h2>Text alerts</h2><span className={`badge ${on ? 'active' : 'plain'}`}>{on ? 'On' : 'Off'}</span></header>
    <form className="body" onSubmit={(e) => { e.preventDefault(); void save(checked); }}>
      <SmsConsentFields checked={checked} onChange={setChecked} />
      <button className="btn primary" type="submit">Save text alert choice</button>
    </form></section>;
}
