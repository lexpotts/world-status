// Moons around the giant planets, and where the sun shines on them, from positions the relay gets from JPL Horizons.
// No map drawing here; see main.ts. Longitudes are east positive and turn with the planet; latitudes planetocentric.
import { craftAt, type TrackRow } from './context';
import type { Vec } from './geomagnetic';

const RAD = Math.PI / 180;
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

/** Each moon's track: [time, longitude and latitude beneath it, km from the planet's center]. Sun: the last number is unused, and
 * the latitude is its angle above the equator, which on a flattened planet isn't the planetocentric latitude beneath it. */
export interface MoonData { body: string; moons: { name: string; note: string; track: TrackRow[] }[]; sun: TrackRow[] }
export interface MoonNow { name: string; note: string; lon: number; lat: number; km: number }

export function moonsAt(d: MoonData, t: number): MoonNow[] {
  return d.moons.flatMap(({ name, note, track }) => {
    const at = craftAt(track, t);
    return at ? [{ name, note, lon: at[0], lat: at[1], km: at[2] }] : [];
  });
}
const dir = (lon: number, lat: number): Vec => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
/**
 * A moon's orbit as [lon, lat] points, starting at the moon: a circle in the plane it moves in (these orbits are within 3% of round).
 * Longitudes on the map turn with the planet, so the plane is found from longitudes measured from the sun, which barely moves in hours.
 */
export function orbitCircle(track: TrackRow[], sun: TrackRow[], t: number, steps = 180): [number, number][] {
  const from = (r: TrackRow): Vec => dir(r[1] - craftAt(sun, r[0])![0], r[2]);
  const a = from(track[0]), b = from(track[track.length - 1]);
  let n: Vec = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const size = Math.hypot(...n);
  n = [n[0] / size, n[1] / size, n[2] / size];
  const at = craftAt(track, t)!, sunLon = craftAt(sun, t)![0];
  const p = dir(at[0] - sunLon, at[1]);
  // Tracks are rounded: make the moon's own direction square to the plane's axis, then turn it around that axis.
  const off = p[0] * n[0] + p[1] * n[1] + p[2] * n[2], q: Vec = [p[0] - off * n[0], p[1] - off * n[1], p[2] - off * n[2]], qs = Math.hypot(...q);
  const u: Vec = [q[0] / qs, q[1] / qs, q[2] / qs];
  const v: Vec = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const c = Math.cos((i / steps) * 2 * Math.PI), s = Math.sin((i / steps) * 2 * Math.PI);
    const x = u[0] * c + v[0] * s, y = u[1] * c + v[1] * s, z = u[2] * c + v[2] * s;
    return [lon180(Math.atan2(y, x) / RAD + sunLon), Math.asin(Math.max(-1, Math.min(1, z))) / RAD];
  });
}

export interface Sunlight {
  /** Middle of the night side as seen from the planet's center: night is the half of the planet around it, flattened or not. */
  night: [number, number];
  /** Latitude where the sun is straight overhead. */
  overhead: number;
  /** Poleward of this latitude the sun doesn't set (on the overhead side) or doesn't rise (on the other). */
  polar: number;
}
/** `flat`: polar radius as a fraction of the equatorial one. The ground's slope, not its direction from the center, decides who sees the sun. */
export function sunlight(sun: TrackRow[], t: number, flat: number): Sunlight | null {
  const at = craftAt(sun, t);
  if (!at) return null;
  const tan = Math.tan(at[1] * RAD);
  return {
    night: [lon180(at[0] + 180), -Math.atan(tan / flat ** 2) / RAD],
    overhead: Math.atan(tan * flat ** 2) / RAD,
    polar: Math.atan(flat ** 2 / Math.max(1e-9, Math.abs(tan))) / RAD,
  };
}
const side = (lat: number) => `${Math.abs(lat).toFixed(0)}°${lat < 0 ? 'S' : 'N'}`;
export function sunNote(s: Sunlight): string {
  const up = s.overhead < 0 ? -1 : 1, name = (x: number) => (x < 0 ? 'South' : 'North');
  const over = Math.abs(s.overhead) < 0.5 ? 'over the equator' : `overhead at ${side(s.overhead)}`;
  if (s.polar > 89) return `The sun is ${over}: it rises and sets almost everywhere now.`;
  return `The sun is ${over}. ${name(up)} of ${side(up * s.polar)} it doesn’t set during a day here; ${name(-up).toLowerCase()} of ${side(-up * s.polar)} it doesn’t rise.`;
}
/** How dark the map is at a point: 0 in daylight, 1 at night, blended over 3° so the edge isn't jagged. */
export function darkness(night: [number, number], lon: number, lat: number): number {
  const a = dir(night[0], night[1]), b = dir(lon, lat);
  return Math.max(0, Math.min(1, Math.asin(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / RAD / 3 + 0.5));
}
