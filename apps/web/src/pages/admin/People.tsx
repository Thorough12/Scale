// Client and aide directories.
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Icon } from '../../lib/icons';
import { fullName } from '../../lib/format';
import { useSession } from '../../hooks/session';
import { Avatar, Empty } from '../../components/ui';
import { Topbar } from '../../components/Topbar';
import { PersonForm } from '../PersonForm';

type Row = { id: number; first_name: string; last_name: string; email: string; city: string | null; zip: string | null; phone: string; preferred_language: string; upcoming: number; status: string; locked: boolean; has_photo: boolean };

export function People() {
  const { role } = useParams();
  const { languages } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ['people', role], queryFn: () => api<Row[]>(`/users?role=${role}`), enabled: role === 'aide' || role === 'client' });
  if (role !== 'aide' && role !== 'client') return <Navigate to="/people/client" replace />;
  const noun = role === 'aide' ? 'Aides' : 'Clients';
  const rows = (list.data ?? []).filter((u) => !q || `${fullName(u)} ${u.email} ${u.city} ${u.zip}`.toLowerCase().includes(q.toLowerCase()));
  return <>
    <Topbar title={noun} sub={`${list.data?.filter((u) => u.status === 'active').length ?? 0} active`}
      actions={<button className="btn primary" id="add" onClick={() => setAdding(true)}><Icon name="plus" /> Add {role === 'aide' ? 'an aide' : 'a client'}</button>} />
    <div className="toolbar"><input type="search" placeholder="Search by name, email, city, or ZIP" aria-label={`Search ${noun}`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="panel table-wrap">
      {rows.length ? <table><thead><tr><th>Name</th><th>Location</th><th>Phone</th><th>Language</th><th>Upcoming</th><th>Status</th></tr></thead><tbody>
        {rows.map((u) => <tr key={u.id} tabIndex={0} onClick={() => navigate(`/person/${u.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/person/${u.id}`)}>
          <td><div className="person"><Avatar u={u} /><div>{fullName(u)}<span>{u.email}</span></div></div></td>
          <td>{u.city || '—'} {u.zip}</td><td>{u.phone || '—'}</td><td>{languages[u.preferred_language] ?? u.preferred_language}</td>
          <td>{u.upcoming} {role === 'aide' ? 'shifts' : 'visits'}</td>
          <td>{u.locked ? <span className="badge locked">Locked</span> : <span className={`badge ${u.status}`}>{u.status === 'active' ? 'Active' : 'Disabled'}</span>}</td>
        </tr>)}</tbody></table>
        : <Empty title={list.isLoading ? 'Loading…' : `No ${noun.toLowerCase()} match`}>{!list.isLoading && 'Try a different name, city, or ZIP code.'}</Empty>}
    </div>
    {adding && <PersonForm person={{ role }} onClose={() => setAdding(false)} />}
  </>;
}
