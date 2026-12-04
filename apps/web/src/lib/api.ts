// Fetch wrapper: same-origin cookies, CSRF header on writes, typed JSON errors.
let csrf = '';
export const setCsrf = (t: string) => { csrf = t; };
let lastTouch = Date.now();
export const lastServerTouch = () => lastTouch;

export class ApiError extends Error { constructor(public status: number, message: string, public data?: any) { super(message); } }
type Opts = { method?: string; body?: unknown; form?: FormData; background?: boolean };

/** Demo build (VITE_DEMO=1): every call is answered by a sample backend inside the browser. */
export const DEMO = import.meta.env.VITE_DEMO === '1';

export async function api<T = any>(path: string, { method = 'GET', body, form, background }: Opts = {}): Promise<T> {
  if (DEMO) {
    const { handle } = await import('../demo/backend');
    try { return (await handle(method, path, form ?? body)) as T; }
    catch (e: any) {
      if (e?.status === 401 && !/^\/auth\/(login|mfa|me)/.test(path)) window.dispatchEvent(new CustomEvent('swift:signed-out', { detail: 'Your session ended. Sign in again to continue.' }));
      throw new ApiError(e?.status ?? 500, e?.message ?? 'Something went wrong.', e?.data);
    }
  }
  const headers: Record<string, string> = { 'x-csrf-token': csrf };
  if (background) headers['x-background'] = '1';
  let payload: BodyInit | undefined;
  if (form) payload = form;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  if (!background) lastTouch = Date.now();
  const data = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : null;
  if (r.status === 401 && !/^\/auth\/(login|mfa|me)/.test(path)) window.dispatchEvent(new CustomEvent('swift:signed-out', { detail: 'Your session ended. Sign in again to continue.' }));
  if (!r.ok) throw new ApiError(r.status, data?.error ?? 'Something went wrong. Try again.', data);
  return data as T;
}
export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });

/** URL of a person's photo. The demo keeps uploaded photos in memory as data URLs. */
export const photoSrc = (id: number): string | undefined =>
  DEMO ? (window as any).__swiftDemoPhotos?.[id] : `/api/users/${id}/photo`;

/** Subscribe to live events (Server-Sent Events, or the demo's in-page event bus). */
export function openLive(on: (type: string, data: any) => void): () => void {
  if (DEMO) {
    const h = (e: Event) => { const d = (e as CustomEvent).detail; on(d.type, d.data); };
    window.addEventListener('swift:demo-event', h);
    return () => window.removeEventListener('swift:demo-event', h);
  }
  const es = new EventSource('/api/events');
  const types = ['notification', 'incoming_call', 'call_ended', 'campaign', 'schedule_changed', 'open_shifts_changed', 'mail', 'session_expired'];
  for (const t of types) es.addEventListener(t, (e) => on(t, JSON.parse((e as MessageEvent).data || '{}')));
  return () => es.close();
}
