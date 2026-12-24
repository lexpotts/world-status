import { craftAt } from './context';
import type { Drawing, Extra, LL } from './giants';
import type { MoonData } from './orbits';

// Shadows the moons throw on their planet, and which moons are in the planet's own shadow. Worked out from where the moons and the sun are.
type Vec = [number, number, number];
const RAD = Math.PI / 180;
/** Radii, km (JPL / IAU). */
export const MOON_KM: Record<string, number> = {
  Phobos: 11.1, Deimos: 6.2, Io: 1821.5, Europa: 1560.8, Ganymede: 2631.2, Callisto: 2410.3, Mimas: 198.2, Enceladus: 252.1, Tethys: 531, Dione: 561.4, Rhea: 763.5, Titan: 2574.8, Iapetus: 734.3,
  Miranda: 235.8, Ariel: 578.9, Umbriel: 584.7, Titania: 788.9, Oberon: 761.4, Proteus: 208, Triton: 1352.6,
};
const vec = (lon: number, lat: number, r = 1): Vec => [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Where a ray of sunlight through `p` (km from the planet's center) meets the planet first; null if it goes past. `sun`: direction to the sun. */
function lands(p: Vec, sun: Vec, radius: number, flat: number): Vec | null {
  const z = 1 / flat, P: Vec = [p[0] / radius, p[1] / radius, (p[2] / radius) * z], S: Vec = [sun[0], sun[1], sun[2] * z];
  const a = dot(S, S), b = dot(P, S), c = dot(P, P) - 1, q = b * b - a * c;
  if (q < 0) return null;
  const s = (b - Math.sqrt(q)) / a; // going away from the sun, the first crossing
  return s > 0 ? [P[0] - s * S[0], P[1] - s * S[1], (P[2] - s * S[2]) / z] : null;
}
/** The map's latitudes are the same as directions from the center, like the moons' and the sun's. */
const place = (v: Vec): LL => [Math.atan2(v[1], v[0]) / RAD, Math.asin(v[2] / Math.hypot(...v)) / RAD];
export interface Shadow { name: string; at: LL | null; edge: LL[] }
export interface MoonAt { name: string; lon: number; lat?: number; km?: number }
/** Shadows on the planet now. `at` is the middle (null when only the rim touches), `edge` the outline as if the sun were a point: about the half-dark line. */
export function shadows(moons: MoonAt[], sun: LL, radius: number, flat: number): Shadow[] {
  const S = vec(...sun), side = Math.hypot(S[0], S[1]) > 1e-6 ? [-S[1], S[0], 0] as Vec : [1, 0, 0] as Vec, n = Math.hypot(...side), u: Vec = [side[0] / n, side[1] / n, 0];
  const v: Vec = [S[1] * u[2] - S[2] * u[1], S[2] * u[0] - S[0] * u[2], S[0] * u[1] - S[1] * u[0]];
  return moons.flatMap((m) => {
    if (m.lat == null || !m.km || !MOON_KM[m.name]) return [];
    const M = vec(m.lon, m.lat, m.km), r = MOON_KM[m.name], mid = lands(M, S, radius, flat);
    const edge = Array.from({ length: 49 }, (_, i) => { const a = (i / 48) * 2 * Math.PI, c = r * Math.cos(a), s = r * Math.sin(a); return lands([M[0] + c * u[0] + s * v[0], M[1] + c * u[1] + s * v[1], M[2] + c * u[2] + s * v[2]], S, radius, flat); }).flatMap((x) => (x ? [place(x)] : []));
    return mid || edge.length > 2 ? [{ name: m.name, at: mid && place(mid), edge }] : [];
  });
}
/** Is the middle of a moon in the planet's shadow? */
export const eclipsed = (m: MoonAt, sun: LL, radius: number, flat: number): boolean => {
  if (m.lat == null || !m.km) return false;
  const S = vec(...sun), back: Vec = [-S[0], -S[1], -S[2]];
  return lands(vec(m.lon, m.lat, m.km), back, radius, flat) != null; // looking back toward the sun, the planet is in the way
};
/** Starts and ends of shadow crossings (the middle of the shadow) within what is known, to the minute. */
export function crossings(d: MoonData, radius: number, flat: number): { name: string; from: number; to: number }[] {
  const out: { name: string; from: number; to: number }[] = [], t0 = d.sun[0]?.[0] ?? 0, t1 = d.sun[d.sun.length - 1]?.[0] ?? 0;
  for (const m of d.moons) {
    let start: number | null = null;
    for (let t = t0; t <= t1; t += 60_000) {
      const s = craftAt(d.sun, t)!, p = craftAt(m.track, t);
      const on = !!p && lands(vec(p[0], p[1], p[2]), vec(s[0], s[1]), radius, flat) != null;
      if (on && start == null) start = t;
      if (!on && start != null) { out.push({ name: m.name, from: start, to: t }); start = null; }
    }
    if (start != null) out.push({ name: m.name, from: start, to: t1 });
  }
  return out;
}
const ring = (edge: LL[]): LL[][] => {
  const pieces: LL[][] = [[]];
  edge.forEach((p, i) => { if (i && Math.abs(p[0] - edge[i - 1][0]) > 180) pieces.push([]); pieces[pieces.length - 1].push(p); });
  return pieces.filter((x) => x.length > 1);
};
export function shadowExtra(id: string, planet: string, radius: number, flat: number, more: string): Extra {
  const draw = (_t: number, sun: LL | null, moons: MoonAt[] = []): Drawing => {
    if (!sun) return {};
    const all = shadows(moons, sun, radius, flat), tip = (s: Shadow) => `<b>${s.name}’s shadow</b><br>${MOON_KM[s.name] < 100 ? `${s.name} is too small to cover the sun; this is where it crosses it` : 'From the middle of it, the sun is eclipsed right now'}`;
    return {
      ground: all.flatMap((s) => ring(s.edge).map((path) => ({ path, color: [255, 236, 170, 255] as [number, number, number, number], width: 1.5, tip: tip(s) }))),
      dots: all.flatMap((s) => (s.at ? [{ lon: s.at[0], lat: s.at[1], color: [0, 0, 0, 255] as [number, number, number, number], radius: 4, tip: tip(s) }] : [])),
      labels: all.flatMap((s) => (s.at ? [{ lon: s.at[0], lat: s.at[1], text: `${s.name}’s shadow`, color: [255, 236, 170, 255] as [number, number, number, number] }] : [])),
    };
  };
  return { id: 'shadows', label: 'Shadows of its moons', on: true, draw, legend: '<span><i style="background:#000;border:1.5px solid rgb(255,236,170)"></i>shadow of a moon</span>',
    note: () => `Drawn whenever a moon passes between the sun and ${planet}, worked out from JPL’s positions for the moons and the sun. ${more}` };
}
