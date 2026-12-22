// Earth's magnetic field and the bubble it blows in the solar wind. Pure math, no drawing.
//  - Inside: IGRF-14, the international reference model of the field made in the core.
//  - Boundary: magnetopause (Shue et al. 1998) and bow shock (Jelínek et al. 2012), empirical shapes
//    fitted to thousands of satellite crossings, driven by the measured solar wind.
// Lengths are in Earth radii (Re) from the center; vectors are Earth-fixed x (0°E), y (90°E), z (north).
import { IGRF_ROWS, IGRF_YEARS } from './igrf.gen';

export type Vec = [number, number, number];
export const RE_KM = 6371.2;
const RAD = Math.PI / 180, NMAX = 13;

export const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec): Vec => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
export const fromLonLat = (lon: number, lat: number, r = 1): Vec =>
  [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
/** → [lon, lat, height above the ground in meters], what the map wants. */
export const toLonLatAlt = (v: Vec): Vec => {
  const r = Math.hypot(...v);
  return [Math.atan2(v[1], v[0]) / RAD, Math.asin(Math.max(-1, Math.min(1, v[2] / r))) / RAD, (r - 1) * RE_KM * 1000];
};

// ---------------------------------------------------------------- main field (IGRF)
const idx = (n: number, m: number) => (n * (n + 1)) / 2 + m;
export interface Field { year: number; g: Float64Array; h: Float64Array }
export const decimalYear = (t: number) => {
  const y = new Date(t).getUTCFullYear(), a = Date.UTC(y, 0, 1);
  return y + (t - a) / (Date.UTC(y + 1, 0, 1) - a);
};
/** Coefficients for a date: interpolated between epochs, carried forward to 2030, held outside 1900–2030. */
export function fieldAt(year: number): Field {
  const last = IGRF_YEARS.length - 1, y = Math.max(IGRF_YEARS[0], Math.min(2030, year));
  let i = 0;
  while (i < last && IGRF_YEARS[i + 1] <= y) i++;
  const g = new Float64Array(idx(NMAX, NMAX) + 1), h = new Float64Array(g.length);
  for (const [k, n, m, ...v] of IGRF_ROWS) {
    const x = i === last ? v[last] + (y - IGRF_YEARS[last]) * v[last + 1]
      : v[i] + ((y - IGRF_YEARS[i]) / (IGRF_YEARS[i + 1] - IGRF_YEARS[i])) * (v[i + 1] - v[i]);
    (k === 'g' ? g : h)[idx(n, m)] = x;
  }
  return { year: y, g, h };
}
/** Field in nT at `p`: [outward, southward, eastward]. Schmidt semi-normalised harmonics. */
export function fieldLocal(f: Field, p: Vec): Vec {
  const r = Math.hypot(...p), ct = p[2] / r, st = Math.max(1e-9, Math.sqrt(1 - Math.min(1, ct * ct))), phi = Math.atan2(p[1], p[0]);
  // Small-scale parts fade fast with height; skip them far out.
  const N = r > 3 ? 5 : r > 1.6 ? 8 : NMAX;
  const P: number[] = [1], D: number[] = [0];
  let br = 0, bt = 0, bp = 0, ar = (1 / r) ** 2;
  for (let n = 1; n <= N; n++) {
    ar /= r;
    for (let m = 0; m <= n; m++) {
      const i = idx(n, m);
      if (m === n) {
        const c = n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n)), j = idx(n - 1, n - 1);
        P[i] = c * st * P[j];
        D[i] = c * (st * D[j] + ct * P[j]);
      } else {
        const j = idx(n - 1, m), s = Math.sqrt(n * n - m * m), k = n > m + 1 ? Math.sqrt((n - 1) ** 2 - m * m) : 0, l = k ? idx(n - 2, m) : 0;
        P[i] = ((2 * n - 1) * ct * P[j] - k * (k ? P[l] : 0)) / s;
        D[i] = ((2 * n - 1) * (ct * D[j] - st * P[j]) - k * (k ? D[l] : 0)) / s;
      }
      const c = Math.cos(m * phi), s = Math.sin(m * phi), gh = f.g[i] * c + f.h[i] * s;
      br += ar * (n + 1) * gh * P[i];
      bt -= ar * gh * D[i];
      bp -= (ar * m * (f.h[i] * c - f.g[i] * s) * P[i]) / st;
    }
  }
  return [br, bt, bp];
}
/** The same field as an Earth-fixed vector. */
export function fieldVec(f: Field, p: Vec): Vec {
  const [br, bt, bp] = fieldLocal(f, p), r = Math.hypot(...p), ct = p[2] / r, st = Math.sqrt(Math.max(0, 1 - ct * ct)), ph = Math.atan2(p[1], p[0]);
  const c = Math.cos(ph), s = Math.sin(ph);
  return [br * st * c + bt * ct * c - bp * s, br * st * s + bt * ct * s + bp * c, br * ct - bt * st];
}
/** Direction of the northern geomagnetic pole: the axis of the best-fitting bar magnet. */
export const dipoleAxis = (f: Field): Vec => unit([-f.g[idx(1, 1)], -f.h[idx(1, 1)], -f.g[idx(1, 0)]]);

/** Follow the field from a point on the ground, up and over, until it lands again (or passes `rMax`). */
/** `floor`: distance of the ground from the center in the direction of a point (1 on a round world). */
export function traceLine(f: Field, start: Vec, rMax = 12, dir = Math.sign(fieldLocal(f, start)[0]) || 1, floor: (p: Vec) => number = () => 1): Vec[] {
  // By default leave the ground, whichever way the field points (dir: 1 along it, -1 against it).
  const along = (p: Vec): Vec => { const b = unit(fieldVec(f, p)); return [b[0] * dir, b[1] * dir, b[2] * dir]; };
  const out: Vec[] = [start];
  let p = start;
  for (let i = 0; i < 1500; i++) {
    const h = 0.045 * Math.hypot(...p);
    const k1 = along(p), k2 = along(add(p, k1, h / 2)), k3 = along(add(p, k2, h / 2)), k4 = along(add(p, k3, h));
    const q: Vec = [0, 1, 2].map((j) => p[j] + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j])) as Vec;
    const r = Math.hypot(...q);
    const ground = floor(q);
    if (r <= ground) {
      const a = Math.hypot(...p) - floor(p), u = unit(add(p, add(q, p, -1), a / (a + ground - r))), g = floor(u);
      out.push([u[0] * g, u[1] * g, u[2] * g]);
      break;
    }
    out.push(q);
    p = q;
    if (r > rMax) break;
  }
  return out;
}
/** The whole line through a point in space, from ground to ground. */
export const traceThrough = (f: Field, p: Vec): Vec[] => [...traceLine(f, p, 12, -1).reverse(), ...traceLine(f, p, 12, 1).slice(1)];
/** Where a compass needle would stand straight up: the wandering magnetic poles. */
export function dipPole(f: Field, north: boolean): [number, number] {
  let best: [number, number] = [0, north ? 80 : -70], b = Infinity;
  const horiz = (lon: number, lat: number) => { const v = fieldLocal(f, fromLonLat(lon, lat)); return Math.hypot(v[1], v[2]); };
  for (let lat = 58; lat < 90; lat += 2) for (let lon = -180; lon < 180; lon += 5) {
    const h = horiz(lon, north ? lat : -lat);
    if (h < b) { b = h; best = [lon, north ? lat : -lat]; }
  }
  for (let step = 2; step > 0.002; step /= 2) {
    for (let moved = true; moved;) {
      moved = false;
      const k = Math.max(0.05, Math.cos(best[1] * RAD));
      for (const [dx, dy] of [[step / k, 0], [-step / k, 0], [0, step], [0, -step]]) {
        const c: [number, number] = [best[0] + dx, Math.max(-89.99, Math.min(89.99, best[1] + dy))], h = horiz(...c);
        if (h < b) { b = h; best = c; moved = true; }
      }
    }
  }
  return [((best[0] + 540) % 360) - 180, best[1]];
}
/** The magnetic equator: where the field lies flat. */
export function dipEquator(f: Field, step = 3): [number, number][] {
  const out: [number, number][] = [];
  for (let lon = -180; lon <= 180; lon += step) {
    let a = -30, b = 30; // outward (positive) in the south, inward in the north
    for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (fieldLocal(f, fromLonLat(lon, m))[0] > 0) a = m; else b = m; }
    out.push([lon, (a + b) / 2]);
  }
  return out;
}

// ---------------------------------------------------------------- the bubble
export interface Wind { /** measured at */ t: number; /** reached Earth at */ arrives: number; speed: number; density: number; bz: number; /** push of the wind, nPa */ pressure: number }
/** Distance of the monitoring spacecraft (Sun–Earth L1), km. */
const L1_KM = 1.5e6;
/**
 * The solar wind reaching Earth at `T`: the newest sample that has had time to travel here from L1
 * (~1 h at 400 km/s). Null if the newest is over 90 minutes stale.
 */
export function windAt(wind: [number, number, number][], mag: [number, number, number][], T: number): Wind | null {
  let best: Wind | null = null;
  for (const [t, speed, density] of wind) {
    if (!(speed > 100) || !(density > 0)) continue; // gaps in the measurement
    const arrives = t + (L1_KM / speed) * 1000;
    if (arrives > T || (best && t < best.t)) continue;
    const m = mag.reduce<[number, number, number] | null>((a, r) => (Math.abs(r[0] - t) <= 20 * 60_000 && r[2] != null && (!a || Math.abs(r[0] - t) < Math.abs(a[0] - t)) ? r : a), null);
    if (m) best = { t, arrives, speed, density, bz: m[2], pressure: 1.6726e-6 * density * speed * speed };
  }
  return best && T - best.arrives <= 90 * 60_000 ? best : null;
}
/** Magnetopause distance at angle `theta` (radians) from the Sun direction. Shue et al. 1998. */
export function magnetopause(w: { pressure: number; bz: number }, theta: number) {
  const p = Math.max(0.05, w.pressure);
  const r0 = (10.22 + 1.29 * Math.tanh(0.184 * (w.bz + 8.14))) * p ** (-1 / 6.6);
  const a = (0.58 - 0.007 * w.bz) * (1 + 0.024 * Math.log(p));
  return r0 * (2 / (1 + Math.cos(theta))) ** a;
}
/** Bow shock distance at angle `theta`. Jelínek et al. 2012. */
export function bowShock(w: { pressure: number }, theta: number) {
  const L = 1.17, c = Math.cos(theta), s = Math.sin(theta);
  return (2 * 15.02 * Math.max(0.05, w.pressure) ** (-1 / 6.55)) / (c + Math.sqrt(c * c + L * L * s * s));
}
/** Outline of a surface as [x toward the Sun, distance from the Sun–Earth line], cut at `xMin`. */
export function outline(r: (theta: number) => number, xMin: number, step = 3): [number, number][] {
  const out: [number, number][] = [];
  for (let d = 0; d < 180; d += step) {
    const th = d * RAD, x = r(th) * Math.cos(th), y = r(th) * Math.sin(th);
    if (x < xMin) {
      const [px, py] = out[out.length - 1], f = (px - xMin) / (px - x);
      out.push([xMin, py + (y - py) * f]);
      break;
    }
    out.push([x, y]);
  }
  return out;
}
/** Half-width of an outline at `x`; 0 ahead of its nose. */
export function widthAt(o: [number, number][], x: number) {
  if (x >= o[0][0]) return 0;
  for (let i = 1; i < o.length; i++) if (o[i][0] <= x) {
    const [ax, ay] = o[i - 1], [bx, by] = o[i];
    return ay + ((by - ay) * (ax - x)) / (ax - bx || 1);
  }
  return o[o.length - 1][1];
}
/**
 * Path of solar wind arriving `rho` from the Sun–Earth line: straight to the bow shock, then round
 * the magnetopause. Each stream keeps its share of the flow between the two surfaces (mass is
 * conserved, spread evenly), which is a simplification: real flow is faster on the flanks.
 */
export function stream(mp: [number, number][], bs: [number, number][], rho: number, xFrom: number, xTo: number, step = 0.5): [number, number][] {
  const out: [number, number][] = [];
  for (let x = xFrom; x >= xTo; x -= step) {
    const b = widthAt(bs, x), m = widthAt(mp, x);
    out.push([x, b <= rho ? rho : Math.sqrt(m * m + (rho / b) ** 2 * (b * b - m * m))]);
  }
  return out;
}
