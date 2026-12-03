// Secure mailbox with threaded replies and machine translation.
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '../lib/api';
import { Icon } from '../lib/icons';
import { ago, fmtDateTime, fullName } from '../lib/format';
import { useSession } from '../hooks/session';
import { Avatar, Dialog, DialogHead, Empty, useConfirm, useFail, useToast } from '../components/ui';
import { Topbar } from '../components/Topbar';

type P = { id: number; first_name: string; last_name: string; role: string; has_photo: boolean };
type Msg = { id: number; subject: string; body: string; preview?: string; created_at: string; read_at: string | null; lang: string | null; sender: P; recipient: P; mine: boolean };
type Recipient = P & { preferred_language: string };

function useTranslateDraft() {
  const { user, languages } = useSession();
  const toast = useToast(), fail = useFail();
  return async (text: string, recipient: Recipient | undefined, setText: (s: string) => void) => {
    if (!text.trim()) return toast('Write your message first.', 'err');
    if (!recipient) return toast('Choose who you are writing to first.', 'err');
    const target = recipient.preferred_language;
    if (target === user.preferred_language) return toast(`${recipient.first_name} uses the same language as you.`);
    try {
      const r = await post<{ text: string }>('/translate', { text, target });
      setText(`${r.text}\n\n— ${languages[user.preferred_language]} —\n${text}`);
      toast(`Translated to ${languages[target]}. Your original is kept below.`);
    } catch (e) { fail(e); }
  };
}

export function Compose({ to, onClose }: { to?: number; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), fail = useFail(), translate = useTranslateDraft();
  const recips = useQuery({ queryKey: ['recipients'], queryFn: () => api<Recipient[]>('/messages/recipients') });
  const [f, setF] = useState({ recipient_id: to ? String(to) : '', subject: '', body: '' });
  const [busy, setBusy] = useState(false);
  const recipient = recips.data?.find((r) => String(r.id) === f.recipient_id);
  const send = async () => {
    if (!f.recipient_id) return toast('Choose who you are writing to.', 'err');
    if (!f.body.trim()) return toast('Write a message before sending.', 'err');
    setBusy(true);
    try { await post('/messages', f); toast('Message sent.'); qc.invalidateQueries({ queryKey: ['messages'] }); onClose(); } catch (e) { fail(e); }
    setBusy(false);
  };
  const groups = [['admin', 'Agency staff'], ['aide', 'Aides'], ['client', 'Clients']] as const;
  return <Dialog label="New message" onClose={onClose}><DialogHead title="New message" onClose={onClose} />
    <form className="dlg-body" id="cf" onSubmit={(e) => { e.preventDefault(); void send(); }}><div className="form-grid">
      <label className="field full">To<select name="recipient_id" value={f.recipient_id} onChange={(e) => setF({ ...f, recipient_id: e.target.value })} required>
        <option value="">Choose a person</option>
        {groups.map(([r, l]) => recips.data?.some((x) => x.role === r) && <optgroup key={r} label={l}>{recips.data.filter((x) => x.role === r).map((x) => <option key={x.id} value={x.id}>{fullName(x)}</option>)}</optgroup>)}
      </select></label>
      <label className="field full">Subject<input name="subject" maxLength={200} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>
      <label className="field full">Message<textarea name="body" required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
    </div></form>
    <div className="dlg-foot">
      <button className="btn" type="button" onClick={() => translate(f.body, recipient, (body) => setF({ ...f, body }))}><Icon name="translate" /> Translate for recipient</button>
      <span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={send}><Icon name="send" /> Send</button></div>
  </Dialog>;
}

export function Mailbox() {
  const [params] = useSearchParams();
  const box = params.get('box') === 'sent' ? 'sent' : 'inbox';
  const openId = params.get('m');
  const [composing, setComposing] = useState(false);
  const list = useQuery({ queryKey: ['messages', box], queryFn: () => api<Msg[]>(`/messages?box=${box}`) });
  return <>
    <Topbar title="Mailbox" sub="Secure messages stay inside Hearth" actions={<button className="btn primary" id="compose" onClick={() => setComposing(true)}><Icon name="plus" /> New message</button>} />
    <div className="tabs"><Link to="/mailbox" aria-current={box === 'inbox' ? 'page' : undefined}>Inbox</Link><Link to="/mailbox?box=sent" aria-current={box === 'sent' ? 'page' : undefined}>Sent</Link></div>
    <div className={`panel mail ${openId ? 'reading' : ''}`}>
      <div className="list">{list.data?.length ? <ul>{list.data.map((m) => {
        const who = box === 'inbox' ? m.sender : m.recipient;
        return <li key={m.id} className={box === 'inbox' && !m.read_at ? 'unread' : ''}><Link to={`/mailbox?${box === 'sent' ? 'box=sent&' : ''}m=${m.id}`} aria-current={String(m.id) === openId ? 'true' : undefined}>
          <Avatar u={who} /><div><div className="top"><span className="n">{fullName(who)}</span><time>{ago(m.created_at)}</time></div><div className="s">{m.subject}</div><div className="p">{m.preview}</div></div></Link></li>;
      })}</ul> : <Empty title={list.isLoading ? 'Loading…' : box === 'inbox' ? 'No messages yet' : 'Nothing sent yet'}>{!list.isLoading && 'Write to your agency or your care team.'}</Empty>}</div>
      <div className="reader">{openId ? <Reader id={openId} box={box} key={openId} /> : <Empty title="Choose a message">Messages are encrypted and visible only to the sender and recipient.</Empty>}</div>
    </div>
    {composing && <Compose onClose={() => setComposing(false)} />}
  </>;
}

function Reader({ id, box }: { id: string; box: string }) {
  const { user, languages, translateEnabled } = useSession();
  const qc = useQueryClient(), toast = useToast(), fail = useFail(), confirm = useConfirm(), navigate = useNavigate(), translateDraft = useTranslateDraft();
  const q = useQuery({ queryKey: ['message', id], queryFn: async () => { const r = await api<{ message: Msg; thread: Msg[] }>(`/messages/${id}`); qc.invalidateQueries({ queryKey: ['unread'] }); return r; } });
  const recips = useQuery({ queryKey: ['recipients'], queryFn: () => api<Recipient[]>('/messages/recipients') });
  const [reply, setReply] = useState('');
  const [tr, setTr] = useState<Record<number, { target: string; out?: string; by?: string; err?: string }>>({});
  if (!q.data) return <div className="loading">{q.error ? (q.error as Error).message : 'Opening…'}</div>;
  const m = q.data.message, other = m.mine ? m.recipient : m.sender;
  const defaultTarget = (t: Msg) => (t.lang === user.preferred_language ? (t.lang === 'en' ? 'es' : 'en') : user.preferred_language);

  const translate = async (t: Msg) => {
    const target = tr[t.id]?.target ?? defaultTarget(t);
    try { const r = await post<{ text: string; provider: string }>('/translate', { text: t.body, target }); setTr((x) => ({ ...x, [t.id]: { target, out: r.text, by: r.provider } })); }
    catch (e) { setTr((x) => ({ ...x, [t.id]: { target, err: (e as Error).message } })); }
  };
  const send = async () => {
    if (!reply.trim()) return;
    try { await post('/messages', { recipient_id: other.id, body: reply, parent_id: m.id }); setReply(''); toast('Reply sent.'); q.refetch(); qc.invalidateQueries({ queryKey: ['messages'] }); } catch (e) { fail(e); }
  };
  const del = async () => {
    if (!await confirm({ title: 'Delete this message?', body: 'It will be removed from your mailbox. The other person keeps their copy.', confirm: 'Delete', danger: true })) return;
    await api(`/messages/${m.id}`, { method: 'DELETE' }).catch(fail);
    toast('Message deleted.'); qc.invalidateQueries({ queryKey: ['messages'] }); navigate(`/mailbox${box === 'sent' ? '?box=sent' : ''}`);
  };

  return <>
    <Link className="btn ghost sm" to={`/mailbox${box === 'sent' ? '?box=sent' : ''}`}><Icon name="left" /> All messages</Link>
    <h2>{m.subject}</h2>
    {q.data.thread.map((t) => <article key={t.id} className={`msg ${t.mine ? 'mine' : ''}`}>
      <header><Avatar u={t.sender} size="sm" /><div className="grow"><b>{t.mine ? 'You' : fullName(t.sender)}</b> <span className="muted small">to {t.recipient.id === user.id ? 'you' : fullName(t.recipient)}</span></div>
        <time>{fmtDateTime(t.created_at)}</time></header>
      <div className="text">{t.body}</div>
      <div className="tools">
        <label className="sr-only" htmlFor={`tl-${t.id}`}>Translate into</label>
        <select id={`tl-${t.id}`} value={tr[t.id]?.target ?? defaultTarget(t)} onChange={(e) => setTr((x) => ({ ...x, [t.id]: { target: e.target.value } }))}>
          {Object.entries(languages).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
        <button className="btn sm" data-tr={t.id} onClick={() => translate(t)}><Icon name="translate" /> Translate</button>
      </div>
      {tr[t.id]?.out && <div className="translated"><span className="by">Translated to {languages[tr[t.id]!.target]} by {tr[t.id]!.by}. Machine translation can be imperfect.</span>{tr[t.id]!.out}</div>}
      {tr[t.id]?.err && <div className="translated"><span className="by">Translation unavailable</span>{tr[t.id]!.err}</div>}
    </article>)}
    <form className="reply" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label className="field">Reply to {other.first_name}<textarea value={reply} onChange={(e) => setReply(e.target.value)} required /></label>
      <div className="tools"><button className="btn primary" type="submit"><Icon name="send" /> Send reply</button>
        {translateEnabled && <button className="btn" type="button" onClick={() => translateDraft(reply, recips.data?.find((r) => r.id === other.id), setReply)}><Icon name="translate" /> Translate my reply</button>}
        <span className="spacer" /><button className="btn ghost danger" type="button" onClick={del}><Icon name="trash" /> Delete</button></div>
    </form>
  </>;
}
