// Fetch wrapper: same-origin cookies, CSRF header on writes, typed JSON errors.
let csrf = '';
export const setCsrf = (t: string) => { csrf = t; };
let lastTouch = Date.now();
export const lastServerTouch = () => lastTouch;

export class ApiError extends Error { constructor(public status: number, message: string, public data?: any) { super(message); } }
type Opts = { method?: string; body?: unknown; form?: FormData; background?: boolean };

export async function api<T = any>(path: string, { method = 'GET', body, form, background }: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-csrf-token': csrf };
  if (background) headers['x-background'] = '1';
  let payload: BodyInit | undefined;
  if (form) payload = form;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  if (!background) lastTouch = Date.now();
  const data = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : null;
  if (r.status === 401 && !/^\/auth\/(login|mfa|me)/.test(path)) window.dispatchEvent(new CustomEvent('hearth:signed-out', { detail: 'Your session ended. Sign in again to continue.' }));
  if (!r.ok) throw new ApiError(r.status, data?.error ?? 'Something went wrong. Try again.', data);
  return data as T;
}
export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
