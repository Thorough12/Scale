// Small shared UI pieces: avatar, status badge, native <dialog> wrapper, toasts, confirm prompts.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ShiftStatus } from '@swift/shared';
import { Icon } from '../lib/icons';
import { STATUS_LABEL } from '../lib/format';
import { photoSrc } from '../lib/api';

type P = { id?: number; first_name: string; last_name: string; has_photo?: boolean } | null | undefined;
export function Avatar({ u, size = '' }: { u: P; size?: '' | 'sm' | 'lg' }) {
  if (!u) return null;
  const src = u.has_photo && u.id ? photoSrc(u.id) : undefined;
  if (src) return <img className={`avatar ${size}`} src={src} alt="" />;
  const initials = `${u.first_name?.[0] ?? '?'}${u.last_name?.[0] ?? ''}`.toUpperCase();
  return <span className={`avatar ${size} c${((u.id ?? 0) % 5) + 1}`} aria-hidden="true">{initials}</span>;
}

export const StatusBadge = ({ status }: { status: ShiftStatus }) => <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>;

// ---------- dialog ----------
export function Dialog({ kind = 'modal', label, onClose, children, dismissable = true }: { kind?: 'modal' | 'drawer' | 'call'; label: string; onClose: () => void; children: ReactNode; dismissable?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return createPortal(
    <dialog ref={ref} className={kind} aria-label={label}
      onCancel={(e) => { e.preventDefault(); if (dismissable) onClose(); }}
      onClick={(e) => { if (e.target === ref.current && dismissable) onClose(); }}>
      {children}
    </dialog>, document.body);
}
export function DialogHead({ title, sub, onClose }: { title: string; sub?: ReactNode; onClose: () => void }) {
  return <div className="dlg-head"><h2>{title}{sub && <span className="sub">{sub}</span>}</h2>
    <button className="btn ghost sm" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>;
}

// ---------- toasts ----------
type Toast = { id: number; msg: string; kind: '' | 'err' | 'warn' };
const ToastCtx = createContext<(msg: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, kind: Toast['kind'] = '') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'err' ? 7000 : 4500);
  }, []);
  return <ToastCtx.Provider value={push}>{children}
    {createPortal(items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>), document.getElementById('toasts')!)}
  </ToastCtx.Provider>;
}
/** Show an error toast unless the user was simply signed out. */
export function useFail() {
  const toast = useToast();
  return useCallback((e: unknown) => { const err = e as { status?: number; message?: string }; if (err?.status !== 401) toast(err?.message ?? String(e), 'err'); }, [toast]);
}

// ---------- confirm ----------
type ConfirmOpts = { title: string; body?: ReactNode; confirm?: string; danger?: boolean; reason?: boolean; reasonLabel?: string };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<{ reason: string } | null>>(async () => null);
export const useConfirm = () => useContext(ConfirmCtx);
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: { reason: string } | null) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const ask = useCallback((o: ConfirmOpts) => new Promise<{ reason: string } | null>((resolve) => { setReason(''); setState({ ...o, resolve }); }), []);
  const done = (v: { reason: string } | null) => { state?.resolve(v); setState(null); };
  return <ConfirmCtx.Provider value={ask}>{children}
    {state && <Dialog label={state.title} onClose={() => done(null)}>
      <DialogHead title={state.title} onClose={() => done(null)} />
      <div className="dlg-body">
        {state.body && <p>{state.body}</p>}
        {state.reason && <label className="field">{state.reasonLabel ?? 'Reason (optional)'}<textarea name="reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      </div>
      <div className="dlg-foot"><button className="btn" onClick={() => done(null)}>Go back</button>
        <button className={`btn ${state.danger ? 'danger solid' : 'primary'}`} data-ok onClick={() => done({ reason })}>{state.confirm ?? 'Confirm'}</button></div>
    </Dialog>}
  </ConfirmCtx.Provider>;
}

export function Empty({ title, children }: { title?: string; children?: ReactNode }) {
  return <div className="empty">{title && <b>{title}</b>}{children}</div>;
}
