// Distance (haversine) and address geocoding.
import { config } from '../config.js';
import { logger } from './logger.js';

type Pt = { lat: number | null; lng: number | null } | null | undefined;
export function milesBetween(a: Pt, b: Pt): number | null {
  if (a?.lat == null || a?.lng == null || b?.lat == null || b?.lng == null) return null;
  const R = 3958.8, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
/** ~110 m precision: enough for a 10-mile radius, less identifying than an exact point. */
export const roundCoord = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 1000) / 1000);

export async function geocode(a: { street?: string; city?: string; state?: string; zip?: string }) {
  const line = [a.street, a.city, a.state, a.zip].filter(Boolean).join(', ');
  if (!line || config.GEOCODER === 'none' || config.NODE_ENV === 'test') return null;
  try {
    if (config.GEOCODER === 'google' && config.GOOGLE_GEOCODING_API_KEY) {
      const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(line)}&key=${config.GOOGLE_GEOCODING_API_KEY}`, { signal: AbortSignal.timeout(6000) });
      const j = (await r.json()) as any; const loc = j.results?.[0]?.geometry?.location;
      return loc ? { lat: roundCoord(loc.lat), lng: roundCoord(loc.lng) } : null;
    }
    const r = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(line)}&benchmark=Public_AR_Current&format=json`, { signal: AbortSignal.timeout(6000) });
    const j = (await r.json()) as any; const m = j.result?.addressMatches?.[0]?.coordinates;
    return m ? { lat: roundCoord(m.y), lng: roundCoord(m.x) } : null;
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'geocoding failed');
    return null;
  }
}
