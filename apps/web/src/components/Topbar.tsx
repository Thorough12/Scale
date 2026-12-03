// Page title bar with the notifications bell.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '../lib/api';
import { Icon } from '../lib/icons';
import { ago } from '../lib/format';

type N = { id: number; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };

export function Topbar({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return <div className="topbar"><h1>{title}{sub && <span className="sub">{sub}</span>}</h1>{actions}<Bell /></div>;
}

function Bell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: N[]; unread: number }>('/notifications', { background: true }), refetchInterval: 60_000 });
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('click', close); return () => document.removeEventListener('click', close);
  }, []);
  const unread = q.data?.unread ?? 0;
  const markAll = async () => { await post('/notifications/read'); qc.invalidateQueries({ queryKey: ['notifications'] }); setOpen(false); };
  return <div className="anchor" ref={ref}>
    <button className="btn ghost bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <Icon name="bell" />{!!unread && <span className="dot">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && <div className="notif-panel">
      <header><b>Notifications</b><button className="btn ghost sm" onClick={markAll}>Mark all read</button></header>
      {q.data?.items.length ? <ul>{q.data.items.map((n) => <li key={n.id} className={n.read_at ? '' : 'unread'}>
        <Link to={n.link ?? '#'} onClick={() => { void post('/notifications/read', { id: n.id }).then(() => qc.invalidateQueries({ queryKey: ['notifications'] })); setOpen(false); }}>
          <span className={`k ${n.kind}`} /><span><span className="t">{n.title}</span><span className="b">{n.body}</span><time>{ago(n.created_at)}</time></span>
        </Link></li>)}</ul>
        : <div className="empty"><b>You're all caught up</b>Updates about shifts and messages appear here.</div>}
    </div>}
  </div>;
}
