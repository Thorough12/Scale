// HIPAA automatic logoff: warn after inactivity, then sign out. Also keeps the server session in step with real use.
import { useEffect, useRef, useState } from 'react';
import { api, lastServerTouch } from '../lib/api';

export function useIdle(idleMinutes: number, onTimeout: () => void) {
  const last = useRef(Date.now());
  const [warning, setWarning] = useState(false);
  useEffect(() => {
    const bump = () => {
      last.current = Date.now();
      if (Date.now() - lastServerTouch() > 60e3) api('/auth/me').catch(() => {});
    };
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      const idle = (Date.now() - last.current) / 60e3;
      if (idle >= idleMinutes) { clearInterval(t); onTimeout(); }
      else setWarning(idle >= idleMinutes - 1.5);
    }, 10e3);
    return () => { evs.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t); };
  }, [idleMinutes, onTimeout]);
  return { warning, stay: async () => { last.current = Date.now(); setWarning(false); await api('/auth/me').catch(() => {}); } };
}
