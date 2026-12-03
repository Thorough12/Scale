// Add or edit a client, aide or staff member, including demographics and photo.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PHI_FIELDS, type Role } from '@hearth/shared';
import { api } from '../lib/api';
import { useSession } from '../hooks/session';
import { Dialog, DialogHead, useFail, useToast } from '../components/ui';
import { CHOICES, DATE_FIELDS, FIELD_LABELS, LONG_FIELDS } from './fields';

export type PersonRecord = { id?: number; role: Role; first_name?: string; last_name?: string; email?: string; preferred_language?: string; city?: string | null; zip?: string | null; lat?: number | null; lng?: number | null; phi?: Record<string, string> };

export function TempPassword({ name, pw, onClose }: { name: string; pw: string; onClose: () => void }) {
  return <Dialog label="Temporary password" onClose={onClose}><DialogHead title="Temporary password" onClose={onClose} />
    <div className="dlg-body"><p>Give this to {name} in person or by phone. It is shown only once, and they will choose their own password when they sign in.</p>
      <div className="temp-pw">{pw}</div><p className="small muted">Do not send passwords by email or text.</p></div>
    <div className="dlg-foot"><button className="btn primary" onClick={onClose}>Done</button></div></Dialog>;
}

export function PersonForm({ person, onClose }: { person: PersonRecord; onClose: () => void }) {
  const { languages } = useSession();
  const navigate = useNavigate(), qc = useQueryClient(), toast = useToast(), fail = useFail();
  const isNew = !person.id, role = person.role;
  const [f, setF] = useState({ first_name: person.first_name ?? '', last_name: person.last_name ?? '', email: person.email ?? '', preferred_language: person.preferred_language ?? 'en',
    city: person.city ?? '', zip: person.zip ?? '', lat: person.lat?.toString() ?? '', lng: person.lng?.toString() ?? '' });
  const [phi, setPhi] = useState<Record<string, string>>(person.phi ?? {});
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<{ id: number; pw: string } | null>(null);
  const noun = role === 'aide' ? 'aide' : role === 'client' ? 'client' : 'staff member';

  const field = (k: string) => {
    const v = phi[k] ?? '', on = (e: { target: { value: string } }) => setPhi((p) => ({ ...p, [k]: e.target.value }));
    if (CHOICES[k]) return <label className="field" key={k}>{FIELD_LABELS[k]}<select name={`phi.${k}`} value={v} onChange={on}>{CHOICES[k]!.map((o) => <option key={o}>{o}</option>)}</select></label>;
    if (LONG_FIELDS.includes(k)) return <label className="field full" key={k}>{FIELD_LABELS[k]}<textarea name={`phi.${k}`} value={v} onChange={on} /></label>;
    return <label className="field" key={k}>{FIELD_LABELS[k]}<input name={`phi.${k}`} type={DATE_FIELDS.includes(k) ? 'date' : k.includes('phone') ? 'tel' : 'text'} value={v} onChange={on} /></label>;
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = async () => {
    if (!f.first_name.trim() || !f.last_name.trim() || !f.email.trim()) return toast('First name, last name, and email are required.', 'err');
    setBusy(true);
    try {
      const body = { ...f, phi };
      let id = person.id!, located = true;
      if (isNew) { const r = await api('/users', { method: 'POST', body: { ...body, role } }); id = r.id; located = r.located; setTemp({ id, pw: r.tempPassword }); }
      else await api(`/users/${id}`, { method: 'PUT', body });
      if (photo) { const fd = new FormData(); fd.append('photo', photo); await api(`/users/${id}/photo`, { method: 'POST', form: fd }); }
      qc.invalidateQueries({ queryKey: ['people'] }); qc.invalidateQueries({ queryKey: ['person', String(id)] });
      if (!located && role !== 'admin') toast("We couldn't find that address on the map. Add coordinates so dispatch can measure distance.", 'warn');
      else toast(isNew ? `${f.first_name} was added.` : 'Changes saved.');
      if (!isNew) onClose();
    } catch (e) { fail(e); }
    setBusy(false);
  };

  if (temp) return <TempPassword name={f.first_name} pw={temp.pw} onClose={() => { onClose(); navigate(`/person/${temp.id}`); }} />;
  return <Dialog kind="drawer" label={isNew ? `Add ${noun}` : 'Edit person'} onClose={onClose}>
    <DialogHead title={isNew ? `Add ${role === 'aide' ? 'an' : 'a'} ${noun}` : `Edit ${person.first_name} ${person.last_name}`} sub={isNew ? 'They will get a temporary password to sign in.' : undefined} onClose={onClose} />
    <form className="dlg-body" id="pf" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      <fieldset><legend>Account</legend><div className="form-grid">
        <label className="field">First name<input name="first_name" value={f.first_name} onChange={set('first_name')} required autoComplete="off" /></label>
        <label className="field">Last name<input name="last_name" value={f.last_name} onChange={set('last_name')} required autoComplete="off" /></label>
        <label className="field">Email<input type="email" name="email" value={f.email} onChange={set('email')} required autoComplete="off" /><span className="hint">Used to sign in.</span></label>
        <label className="field">Preferred language<select name="preferred_language" value={f.preferred_language} onChange={set('preferred_language')}>
          {Object.entries(languages).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select><span className="hint">Messages can be translated into this language.</span></label>
        <label className="field full">Photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /><span className="hint">JPG, PNG, or WebP up to 5 MB. Location data is removed.</span></label>
      </div></fieldset>
      <fieldset><legend>Address</legend><div className="form-grid">
        {field('street')}{field('unit')}
        <label className="field">City<input name="city" value={f.city} onChange={set('city')} /></label>
        {field('state')}
        <label className="field">ZIP code<input name="zip" inputMode="numeric" value={f.zip} onChange={set('zip')} /></label>
        {field('phone')}
        <details className="full"><summary className="small">Set map location manually</summary>
          <p className="small muted">Location is looked up from the address automatically. Enter coordinates only if the lookup fails.</p>
          <div className="form-grid"><label className="field">Latitude<input name="lat" inputMode="decimal" value={f.lat} onChange={set('lat')} /></label>
            <label className="field">Longitude<input name="lng" inputMode="decimal" value={f.lng} onChange={set('lng')} /></label></div></details>
      </div></fieldset>
      {role !== 'admin' && <fieldset><legend>Demographics</legend><div className="form-grid">{['dob', 'gender', 'race', 'ethnicity', 'marital_status', 'languages_spoken'].map(field)}</div></fieldset>}
      <fieldset><legend>{role === 'client' ? 'Care information' : role === 'aide' ? 'Work details' : 'Role'}</legend><div className="form-grid">{(PHI_FIELDS[role] as readonly string[]).map(field)}</div></fieldset>
      {role !== 'admin' && <fieldset><legend>Emergency contact</legend><div className="form-grid">{['emergency_name', 'emergency_relationship', 'emergency_phone'].map(field)}</div></fieldset>}
    </form>
    <div className="dlg-foot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" id="pf-save" disabled={busy} onClick={save}>{isNew ? `Add ${noun}` : 'Save changes'}</button></div>
  </Dialog>;
}
