// The live call-out ladder: who is being called, in distance order, and how each call ended.
import type { Campaign } from '@hearth/shared';
import { Avatar } from './ui';
import { ago, fmtDay, fmtRange, fullName } from '../lib/format';
import { useSession } from '../hooks/session';

const CALL_STATUS: Record<string, string> = { queued: 'waiting', ringing: 'calling now', accepted: 'accepted', declined: 'declined', no_answer: 'no answer', skipped: 'not called' };
const HEAD: Record<string, string> = { active: 'Calling nearby aides', filled: 'Filled', exhausted: 'No one accepted', stopped: 'Stopped' };

export function CampaignLadder({ c, withShift, onStop, onOpen }: { c: Campaign; withShift?: boolean; onStop?: () => void; onOpen?: () => void }) {
  const { radiusMiles } = useSession();
  const s = c.shift;
  return <div className="campaign">
    <div className="head">
      <div className="grow">
        <h3>{withShift && s ? `${fullName(s.client)}, ${fmtDay(s.start_at)} ${fmtRange(s)}` : HEAD[c.status]}</h3>
        <span className="muted small">{withShift ? `${HEAD[c.status]} · started ${ago(c.created_at)}` : `Started ${ago(c.created_at)}, nearest aide first`}</span>
      </div>
      {c.status === 'active' && onStop && <button className="btn sm" onClick={onStop}>Stop calls</button>}
      {withShift && onOpen && <button className="btn sm" onClick={onOpen}>Open shift</button>}
    </div>
    {c.attempts.length ? <ol className="ladder">{c.attempts.map((a) => <li key={a.id} className={a.status}>
      <span className="pos">{a.position}</span><Avatar u={{ id: a.aide_id, first_name: a.first_name, last_name: a.last_name, has_photo: a.has_photo }} size="sm" />
      <span><b>{a.first_name} {a.last_name}</b> · {a.distance_mi} mi</span><span className="st">{CALL_STATUS[a.status]}</span></li>)}</ol>
      : <p className="muted">No available aides within {radiusMiles} miles. Assign someone manually.</p>}
  </div>;
}
