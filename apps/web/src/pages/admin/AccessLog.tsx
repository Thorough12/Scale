// HIPAA access log: who opened or changed health information, with tamper detection.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Topbar } from '../../components/Topbar';

type Entry = { id: number; ts: string; action: string; resource: string | null; resource_id: string | null; outcome: string; ip: string | null; first_name: string | null; last_name: string | null };
const LABEL: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.lockout': 'Account locked', 'session.expired': 'Session timed out', 'phi.view': 'Viewed record',
  'phi.list': 'Viewed list', 'phi.update': 'Updated record', 'user.create': 'Created account', 'user.delete': 'Deleted account', 'shift.calloff': 'Called off shift',
  'shift.cancel': 'Cancelled shift', 'shift.create': 'Created shift', 'shift.assign': 'Assigned caregiver', 'shift.reassign': 'Reassigned caregiver', 'shift.claim': 'Claimed open shift',
  'message.read': 'Read message', 'message.send': 'Sent message', 'access.denied': 'Access denied', 'audit.view': 'Viewed access log', translate: 'Translated text',
  'dispatch.accept': 'Accepted call-out', 'dispatch.decline': 'Declined call-out', 'dispatch.campaign_started': 'Call-out started', 'user.photo_upload': 'Uploaded photo',
};
const FILTERS: [string, string][] = [['', 'All activity'], ['auth', 'Sign-ins'], ['phi', 'Record access'], ['shift', 'Scheduling'], ['message', 'Messages'], ['dispatch', 'Call-outs'], ['denied', 'Denied access'], ['user.', 'Account changes']];

export function AccessLog() {
  const [filter, setFilter] = useState('');
  const q = useQuery({ queryKey: ['audit', filter], queryFn: () => api<{ items: Entry[]; chain: { ok: boolean; brokenAt?: number; entries?: number } }>(`/audit?limit=200${filter ? `&action=${encodeURIComponent(filter)}` : ''}`) });
  const chain = q.data?.chain;
  return <>
    <Topbar title="Access log" sub="Who opened or changed health information, and when" />
    <div className="toolbar">
      {chain && <span className={`badge ${chain.ok ? 'active' : 'cancelled'}`}>{chain.ok ? `Log intact — ${chain.entries} entries verified, none altered` : `Tampering detected at entry ${chain.brokenAt}`}</span>}
      <span className="spacer" />
      <select aria-label="Filter by activity" value={filter} onChange={(e) => setFilter(e.target.value)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </div>
    <div className="panel table-wrap"><table className="audit"><thead><tr><th>When</th><th>Who</th><th>Activity</th><th>Record</th><th>Result</th><th>IP address</th></tr></thead><tbody>
      {q.data?.items.map((r) => <tr key={r.id}>
        <td>{new Date(r.ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'medium' })}</td>
        <td>{r.first_name ? `${r.first_name} ${r.last_name}` : <span className="muted">System</span>}</td>
        <td>{LABEL[r.action] ?? r.action} <code>{r.action}</code></td>
        <td>{r.resource ? `${r.resource} #${r.resource_id ?? ''}` : '—'}</td>
        <td><span className={`badge ${r.outcome === 'success' ? 'active' : 'cancelled'}`}>{r.outcome}</span></td>
        <td>{r.ip ?? '—'}</td></tr>)}
    </tbody></table></div>
  </>;
}
