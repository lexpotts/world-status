import { outline } from './feeds';
import { esc } from './util';

// The usual route of the clicked aircraft: words for its card, and the shortest path for the map.
type XY = [number, number];
interface Port { name: string; city?: string; country?: string; code: string; lon: number; lat: number }
export interface Flight {
  icao24: string; fits: boolean | null;
  airframe: { type: string | null; reg: string | null; owner: string | null; country: string | null } | null;
  route: { flight: string; airline: string | null; from: Port; via: Port | null; to: Port } | null;
}
const RAD = Math.PI / 180;
/** Shortest path between two places, a point about every 100 km. */
export function greatCircle([x1, y1]: XY, [x2, y2]: XY): XY[] {
  const v = (x: number, y: number) => [Math.cos(y * RAD) * Math.cos(x * RAD), Math.cos(y * RAD) * Math.sin(x * RAD), Math.sin(y * RAD)];
  const a = v(x1, y1), b = v(x2, y2), w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (w < 1e-6) return [[x1, y1], [x2, y2]];
  const n = Math.max(2, Math.ceil((w * 6371) / 100));
  return Array.from({ length: n + 1 }, (_, i): XY => {
    const p = Math.sin((1 - i / n) * w) / Math.sin(w), q = Math.sin((i / n) * w) / Math.sin(w), [x, y, z] = a.map((k, j) => p * k + q * b[j]);
    return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
  });
}
let flight: Flight | null = null;
export const setFlight = (f: Flight | null) => { flight = f; };
/** Lines from where it left to the aircraft, and on to where it is going; none when the listed route can't be right. */
export function flightLines(icao: unknown, at: XY): { path: XY[]; flown: boolean }[] {
  const r = flight?.route;
  if (!r || flight!.icao24 !== icao || !flight!.fits || r.via) return [];
  const leg = (a: XY, b: XY, flown: boolean) => outline(greatCircle(a, b), true).map((path) => ({ path, flown }));
  return [...leg([r.from.lon, r.from.lat], at, true), ...leg(at, [r.to.lon, r.to.lat], false)];
}
const port = (p: Port) => `${esc(p.city || p.name)} <span class="dim">(${esc(p.code)})</span>`;
export function flightCard(f: Flight): string {
  const row = (k: string, v: string | null | undefined) => (v ? `<div><span class="dim">${k}</span> ${v}</div>` : ''), a = f.airframe, r = f.route;
  return row('Aircraft', a && [a.type, a.reg].filter(Boolean).map((x) => esc(x!)).join(', ')) + row('Owner', a?.owner && esc(a.owner)) + row('Airline', r?.airline && esc(r.airline)) +
    (r ? row('Usual route', `${port(r.from)}${r.via ? ` → ${port(r.via)}` : ''} → ${port(r.to)}`) : '') +
    (r && f.fits === false ? '<div class="dim small">It isn’t anywhere near that route now, so the listing is probably out of date.</div>' : '') +
    (a || r ? '<div class="dim small">Type and route: <a href="https://www.adsbdb.com/" target="_blank" rel="noopener">adsbdb</a>, by volunteers. The route is the one this flight number usually flies.</div>' : '');
}
