// What the planets with measurements (the four giants and Mars) share: magnetic field lines and strength around a flattened planet, measured
// maps colored over the clouds, and rings. Each planet's own data: jupiter.ts, outer.ts and mars.ts. No map drawing here; see main.ts.
// Longitudes are east positive; latitudes planetocentric, IAU north up; lengths in the planet's equatorial radii.
import { add, cross, dipoleAxis, fieldLocal, fromLonLat, RE_KM, toLonLatAlt, traceLine, unit, type Field, type Vec } from './geomagnetic';
import type { TrackRow } from './context';
import { splitDateLine } from './magnetosphere';

export type RGB = [number, number, number];
export type LL = [number, number];
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- magnetic field
export type FieldRow = ['g' | 'h', number, number, number];
export function makeField(rows: FieldRow[], year: number): Field {
  const nmax = 13; // fieldLocal reads up to degree 13: what a model leaves out must be 0, not missing
  const g = new Float64Array(((nmax + 1) * (nmax + 2)) / 2), h = new Float64Array(g.length);
  for (const [k, n, m, v] of rows) (k === 'g' ? g : h)[(n * (n + 1)) / 2 + m] = v;
  return { year, g, h };
}
export interface GiantLine { path: Vec[]; ground: LL[][]; color: RGB; shell: number }
export interface Magnet {
  /** Distance of the 1-bar level from the center at a latitude (equatorial radii). */
  surfaceRadius: (lat: number) => number;
  /** Field strength at the 1-bar level, in gauss (Earth's surface: 0.25 to 0.65). */
  strength: (lon: number, lat: number) => number;
  /** How far out each set of lines crosses the magnetic equator, and its color. */
  shells: [number, RGB][];
  lines: () => GiantLine[];
  /** Ends of the bar magnet that best fits the field. */
  poles: { north: LL; south: LL };
}
/** `flat`: polar radius as a fraction of the equatorial one. */
export function magnet(field: Field, flat: number, shells: [number, RGB][]): Magnet {
  const surfaceRadius = (lat: number) => 1 / Math.hypot(Math.cos(lat * RAD), Math.sin(lat * RAD) / flat);
  const floorAt = (p: Vec) => surfaceRadius(Math.asin(p[2] / Math.hypot(...p)) / RAD);
  /** [lon, lat, height in meters on the map's Earth-sized globe]. */
  const toMap = (v: Vec): Vec => {
    const r = Math.hypot(...v), f = floorAt(v);
    return [Math.atan2(v[1], v[0]) / RAD, Math.asin(v[2] / r) / RAD, Math.max(0, r / f - 1) * RE_KM * 1000];
  };
  let cache: GiantLine[] | null = null;
  const lines = () => {
    if (cache) return cache;
    const axis = dipoleAxis(field), spin: Vec = [0, 0, 1];
    // A field lined up with the spin (Saturn's) has no tilt to take a direction from.
    const e1 = unit(Math.hypot(...cross(spin, axis)) > 1e-6 ? cross(spin, axis) : [1, 0, 0]), e2 = cross(axis, e1);
    cache = [];
    for (const [L, color] of shells) for (let ml = 0; ml < 360; ml += 30) {
      const b = ml * RAD, seed = add([e1[0] * L * Math.cos(b), e1[1] * L * Math.cos(b), e1[2] * L * Math.cos(b)], e2, L * Math.sin(b));
      const trace = (dir: number) => traceLine(field, seed, 12, dir, floorAt);
      const path = [...trace(-1).reverse(), ...trace(1).slice(1)].map(toMap);
      cache.push({ path, ground: splitDateLine(path.map((p): LL => [p[0], p[1]])), color, shell: L });
    }
    return cache;
  };
  const a = dipoleAxis(field), up: Vec = a[2] > 0 ? a : [-a[0], -a[1], -a[2]];
  const lon = Math.atan2(up[1], up[0]) / RAD, lat = Math.asin(up[2]) / RAD;
  return {
    surfaceRadius, shells, lines,
    strength: (lo, la) => Math.hypot(...fieldLocal(field, fromLonLat(lo, la, surfaceRadius(la)))) / 1e5,
    poles: { north: [lon, lat], south: [lon > 0 ? lon - 180 : lon + 180, -lat] },
  };
}

/** Where field lines that cross the magnetic equator at `reach` radii come down, around both poles, where the model has them. */
export function footprints(f: Field, reach: number, steps = 72): [LL[], LL[]] {
  const a = dipoleAxis(f), e1 = unit(cross([0, 0, 1], a)), e2 = cross(a, e1);
  const ring = (dir: number) => Array.from({ length: steps + 1 }, (_, i): LL => {
    const b = ((i % steps) / steps) * 2 * Math.PI, seed: Vec = add([e1[0] * reach * Math.cos(b), e1[1] * reach * Math.cos(b), e1[2] * reach * Math.cos(b)], e2, reach * Math.sin(b));
    const p = traceLine(f, seed, 60, dir), end = toLonLatAlt(p[p.length - 1]);
    return [end[0], end[1]];
  });
  return [ring(1), ring(-1)];
}
/** Field lines turned east by some degrees. */
export function turnLines(lines: GiantLine[], east: number): GiantLine[] {
  const move = (lon: number) => ((((lon + east + 180) % 360) + 360) % 360) - 180;
  return lines.map((l) => {
    const path = l.path.map((p): Vec => [move(p[0]), p[1], p[2]]);
    return { ...l, path, ground: splitDateLine(path.map((p): LL => [p[0], p[1]])) };
  });
}

// ---------------------------------------------------------------- measured maps
export interface Measure {
  id: string; label: string; short: string; unit: string; when: string;
  domain: [number, number];
  /** Low to high. */
  ramp: RGB[];
  value: (lon: number, lat: number, frame?: number) => number | null;
  digits: number;
  /** Cells computed across and down; `smooth` blends between them (no gaps in the data). */
  grid: [number, number]; smooth: boolean;
  /** Turns with the magnetic field (`World.turn`), not with the maps. */
  turns?: boolean;
  /** Changes with time: which picture to show at a moment. `value` is then given that number. */
  frame?: (t: number) => number;
  /** Pictures fetched one at a time: is this one here yet, and get it. */
  picture?: { has: (frame: number) => boolean; load: (frame: number) => Promise<void> };
  /** What `when` should say at a moment, if that changes. */
  whenAt?: (t: number) => string;
  note: string;
}
export const link = (url: string, text: string) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
export function rampColor(m: Measure, v: number): RGB {
  const x = Math.max(0, Math.min(1, (v - m.domain[0]) / (m.domain[1] - m.domain[0]))) * (m.ramp.length - 1), i = Math.min(m.ramp.length - 2, Math.floor(x));
  return [0, 1, 2].map((k) => Math.round(m.ramp[i][k] + (m.ramp[i + 1][k] - m.ramp[i][k]) * (x - i))) as RGB;
}
/** Colors for every cell, north first, clear where nothing was measured. */
export function measurePixels(m: Measure, frame?: number): Uint8ClampedArray<ArrayBuffer> {
  const [w, h] = m.grid, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = m.value(((x + 0.5) / w) * 360 - 180, 90 - ((y + 0.5) / h) * 180, frame);
    if (v != null) out.set([...rampColor(m, v), 255], (y * w + x) * 4);
  }
  return out;
}
export function paintMeasure(m: Measure, frame?: number): HTMLCanvasElement {
  const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const cells = make(...m.grid), out = make(1440, 720), g = out.getContext('2d')!;
  cells.getContext('2d')!.putImageData(new ImageData(measurePixels(m, frame), ...m.grid), 0, 0);
  g.imageSmoothingEnabled = m.smooth;
  g.imageSmoothingQuality = 'high';
  g.drawImage(cells, 0, 0, 1440, 720);
  return out;
}
export const measureWhen = (m: Measure, t: number) => m.whenAt?.(t) ?? m.when;
export const measureLegend = (m: Measure, t: number) =>
  `<div class="legend-item"><b>${m.short} <span class="dim">(${m.unit})</span></b><div class="ramp" style="background:linear-gradient(90deg,${m.ramp.map((c) => `rgb(${c})`).join(',')})"></div><div class="ramp-labels"><span>${m.domain[0]}</span><span>${(m.domain[0] + m.domain[1]) / 2}</span><span>${m.domain[1]}</span></div><div class="dim">${measureWhen(m, t)}</div></div>`;
export const linesLegend = (g: World) =>
  `<div class="legend-item"><b>Magnetic field lines</b><div class="chips">${g.linesLegend ?? `${(g.magnet?.shells ?? []).map(([L, c]) => `<span><i style="background:rgb(${c})"></i>${L}</span>`).join('')}<span>reach, ${g.name} radii from center</span>`}</div></div>`;


// ---------------------------------------------------------------- rings
type RGBA4 = [number, number, number, number];
/** A wide sheet of rings from the center out: `rgba(r)` is the color at r equatorial radii. */
export interface RingSheet { inner: number; outer: number; rgba: (r: number) => RGBA4; steps: number }
/** Rings, as a sheet (Saturn) or as thin circles, too narrow for a picture to hold. */
export interface Rings { note: string; sheet?: RingSheet; circles?: { r: number; color: RGBA4 }[] }
/** A circle around the equator at r equatorial radii, as [lon, lat, height in m]. */
export const ringCircle = (r: number): Vec[] => Array.from({ length: 181 }, (_, i) => [i * 2 - 180, 0, (r - 1) * RE_KM * 1000]);
/** A flat ring around the equator for deck's BitmapLayer: the picture runs from the inner edge (left) to the outer (right). */
export function ringMesh(inner: number, outer: number, around = 180, across = 8) {
  const cols = across + 1, rows = around + 1;
  const positions = new Float64Array(rows * cols * 3), texCoords = new Float32Array(rows * cols * 2), indices = new Uint32Array(around * across * 6);
  let k = 0;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const o = i * cols + j, u = j / across;
    positions.set([(i / around) * 360 - 180, 0, (inner + (outer - inner) * u - 1) * RE_KM * 1000], o * 3);
    texCoords.set([u, 0.5], o * 2);
    if (i && j) indices.set([o - cols, o - cols - 1, o - 1, o - cols, o - 1, o], (k++) * 6);
  }
  return { vertexCount: indices.length, positions, indices, texCoords };
}
/** The ground from `from`° to a pole, which web map tiles leave out, for the same trick: the picture is a whole-world one, north first. */
export function capMesh(pole: 1 | -1, from = 84.9, around = 120, down = 6) {
  const cols = around + 1, positions = new Float64Array((down + 1) * cols * 3), texCoords = new Float32Array((down + 1) * cols * 2), indices = new Uint32Array(around * down * 6);
  let k = 0;
  for (let i = 0; i <= down; i++) for (let j = 0; j <= around; j++) {
    const o = i * cols + j, lat = pole * (from + ((90 - from) * i) / down);
    positions.set([(j / around) * 360 - 180, lat, 3000], o * 3); // a little up, clear of the globe
    texCoords.set([j / around, (90 - lat) / 180], o * 2);
    if (i && j) indices.set(pole > 0 ? [o - cols, o - 1, o - cols - 1, o - cols, o, o - 1] : [o - cols, o - cols - 1, o - 1, o - cols, o - 1, o], (k++) * 6); // counterclockwise from outside
  }
  return { vertexCount: indices.length, positions, indices, texCoords };
}
export function paintRings(r: RingSheet): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = r.steps; c.height = 2;
  const g = c.getContext('2d')!, data = g.createImageData(r.steps, 2);
  for (let x = 0; x < r.steps; x++) {
    const p = r.rgba(r.inner + ((x + 0.5) / r.steps) * (r.outer - r.inner));
    data.data.set(p, x * 4); data.data.set(p, (r.steps + x) * 4);
  }
  g.putImageData(data, 0, 0);
  return c;
}

/** A standing slice through the space around the planet, from pole side to pole side at one longitude, for the same picture trick:
 * across is distance (inner to outer, equatorial radii), down is latitude (north first). */
export function sliceMesh(lon: number, inner: number, outer: number, lat: number, across = 24, down = 30) {
  const cols = across + 1, positions = new Float64Array((down + 1) * cols * 3), texCoords = new Float32Array((down + 1) * cols * 2), indices = new Uint32Array(across * down * 6);
  let k = 0;
  for (let i = 0; i <= down; i++) for (let j = 0; j <= across; j++) {
    const o = i * cols + j, u = j / across, v = i / down;
    positions.set([lon, lat * (1 - 2 * v), (inner + (outer - inner) * u - 1) * RE_KM * 1000], o * 3);
    texCoords.set([u, v], o * 2);
    if (i && j) indices.set([o - cols, o - cols - 1, o - 1, o - cols, o - 1, o], (k++) * 6);
  }
  return { vertexCount: indices.length, positions, indices, texCoords };
}
export function paintFog(f: Fog, w = 256, h = 192): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!, img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set(f.rgba(f.inner + ((x + 0.5) / w) * (f.outer - f.inner), f.lat * (1 - (2 * (y + 0.5)) / h)), (y * w + x) * 4);
  g.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- things only one planet has data for
/** Something thin around the planet, the same all the way around: its color by distance (equatorial radii) and latitude, up to `lat` either side. */
export interface Fog { inner: number; outer: number; lat: number; rgba: (r: number, lat: number) => RGBA4 }
export interface Drawing {
  /** On the cloud tops, in every view. */
  ground?: { path: LL[]; color: RGBA4; width: number; tip: string }[];
  dots?: { lon: number; lat: number; color: RGBA4; radius: number; tip: string }[];
  labels?: { lon: number; lat: number; text: string; color: RGBA4 }[];
  /** Out in space, Globe view only. */
  space?: { path: Vec[]; color: RGBA4; width: number }[];
  fog?: Fog;
}
export interface Extra {
  id: string; label: string;
  /** Shown until switched off. */
  on: boolean;
  /** Only drawn in Globe view. */
  globe?: boolean;
  /** Offer a view from far off to the side. */
  side?: boolean;
  legend: string;
  note: (t: number) => string;
  /** `sun`: the longitude and latitude the sun is over; null until it's known. `moons`: where the moons are, once known. */
  draw: (t: number, sun: LL | null, moons?: { name: string; lon: number; lat?: number; km?: number }[]) => Drawing;
}

/** One planet with measurements: what the panel offers and what the map draws. */
export interface World {
  id: string; name: string;
  /** Equatorial radius, km, and the polar radius as a fraction of it. */
  radiusKm: number; flat: number;
  /** Left out where there is no field to draw. */
  magnet?: Pick<Magnet, 'lines' | 'shells'>;
  /** Where the sun is over the planet around a moment, for one without moons; the others get it with their moons. */
  sunTrack?: (t: number) => TrackRow[];
  /** Color key for the field lines, if it isn't how far out they reach. */
  linesLegend?: string;
  /** What the map without a measurement is called. */
  plain?: string;
  /** Fetch big tables the first time the planet is opened; until `ready`, measurements aren't drawn. */
  load?: () => Promise<void>;
  ready?: () => boolean;
  /** Zoom for the view from the side (most bubbles need the farthest, -2). */
  sideZoom?: number;
  /** Degrees around from the sun to look from; 90 (square on) unless the bubble is too big to fit that way. */
  sideTurn?: number;
  /** How far east of its place in `magnet` the field has turned by a moment, degrees: only where the planet's spin is known better than the maps count it. */
  turn?: (t: number) => number;
  /** Under the field line switch while it is on. */
  linesNote?: string;
  measures: Measure[];
  rings?: Rings;
  /** Switches for what only this planet has. */
  extras?: Extra[];
  /** Who made the cloud maps, and what the black parts are. */
  credits: string;
  /** Fold-outs with charts at the bottom, and how to make each respond (it is given its own fold-out to look in). */
  charts: { id: string; title: string; html: () => string; wire: (root: ParentNode) => void }[];
}
/** A giant planet, whose whole field is known. */
export interface Giant extends World { magnet: Magnet }
export const OPAL_LINK = `<a href="https://archive.stsci.edu/hlsp/opal" target="_blank" rel="noopener">Hubble OPAL</a> (NASA/ESA, PI: Simon, GO13937, STScI; <a href="https://dx.doi.org/10.17909/T9G593" target="_blank" rel="noopener">doi:10.17909/T9G593</a>)`;
export const HUBBLE_CREDIT = 'NASA/ESA Hubble, OPAL program (PI: Simon, GO13937), STScI';
