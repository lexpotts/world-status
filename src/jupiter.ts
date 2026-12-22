// Jupiter: dated cloud maps, and what spacecraft and telescopes measured there: the magnetic field
// (Juno), heat below the clouds (Juno), the upper atmosphere (Keck) and one probe's way down (Galileo).
// Data is baked by scripts/gen-jupiter.py. No map drawing here; see main.ts.
// Longitudes are System III, east positive; latitudes planetocentric; lengths in Jupiter's equatorial radii.
import { CLOUD_MAPS, DEEP_HEAT, JRM33_ROWS, PROBE, UPPER_TEMP } from './jupiter.gen';
import { add, cross, dipoleAxis, fieldLocal, fromLonLat, RE_KM, traceLine, unit, type Field, type Vec } from './geomagnetic';
import { splitDateLine } from './magnetosphere';

type RGB = [number, number, number];
type LL = [number, number];
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- magnetic field (JRM33)
/** Polar radius as a fraction of the equatorial one: Jupiter spins itself 6.5% flat. */
const FLAT = 66854 / 71492;
/** Distance of the 1-bar level from the center at a latitude (equatorial radii). */
export const surfaceRadius = (lat: number) => 1 / Math.hypot(Math.cos(lat * RAD), Math.sin(lat * RAD) / FLAT);
const floorAt = (p: Vec) => surfaceRadius(Math.asin(p[2] / Math.hypot(...p)) / RAD);
const NMAX = 13;
export const JUPITER_FIELD: Field = (() => {
  const g = new Float64Array(((NMAX + 1) * (NMAX + 2)) / 2), h = new Float64Array(g.length);
  for (const [k, n, m, v] of JRM33_ROWS) (k === 'g' ? g : h)[(n * (n + 1)) / 2 + m] = v;
  return { year: 2021, g, h };
})();
/** Field strength at the 1-bar level, in gauss (Earth's surface: 0.25 to 0.65). */
export const fieldStrength = (lon: number, lat: number) => Math.hypot(...fieldLocal(JUPITER_FIELD, fromLonLat(lon, lat, surfaceRadius(lat)))) / 1e5;

/** How far out each set of lines crosses the magnetic equator, and its color. Io orbits at 5.9. */
export const SHELLS: [number, RGB][] = [[1.5, [255, 120, 90]], [2.2, [255, 190, 90]], [3.2, [190, 230, 110]], [4.4, [90, 220, 190]], [5.9, [90, 170, 255]]];
export interface JupiterLine { path: Vec[]; ground: LL[][]; color: RGB; shell: number }
/** [lon, lat, height in meters on the map's Earth-sized globe]. */
const toMap = (v: Vec): Vec => {
  const r = Math.hypot(...v), f = floorAt(v);
  return [Math.atan2(v[1], v[0]) / RAD, Math.asin(v[2] / r) / RAD, Math.max(0, r / f - 1) * RE_KM * 1000];
};
let lineCache: JupiterLine[] | null = null;
export function jupiterLines(): JupiterLine[] {
  if (lineCache) return lineCache;
  const axis = dipoleAxis(JUPITER_FIELD), e1 = unit(cross([0, 0, 1], axis)), e2 = cross(axis, e1);
  lineCache = [];
  for (const [L, color] of SHELLS) for (let ml = 0; ml < 360; ml += 30) {
    const b = ml * RAD, seed = add([e1[0] * L * Math.cos(b), e1[1] * L * Math.cos(b), e1[2] * L * Math.cos(b)], e2, L * Math.sin(b));
    const trace = (dir: number) => traceLine(JUPITER_FIELD, seed, 12, dir, floorAt);
    const path = [...trace(-1).reverse(), ...trace(1).slice(1)].map(toMap);
    lineCache.push({ path, ground: splitDateLine(path.map((p): LL => [p[0], p[1]])), color, shell: L });
  }
  return lineCache;
}
/** Ends of the bar magnet that best fits the field, tilted 10° from the spin axis. */
export const MAGNETIC_POLES = (() => {
  const a = dipoleAxis(JUPITER_FIELD), up: Vec = a[2] > 0 ? a : [-a[0], -a[1], -a[2]];
  const lon = Math.atan2(up[1], up[0]) / RAD, lat = Math.asin(up[2]) / RAD;
  return { north: [lon, lat] as LL, south: [lon > 0 ? lon - 180 : lon + 180, -lat] as LL };
})();

// ---------------------------------------------------------------- measured maps
/** Microwave brightness temperature of the 2° band at a latitude, K; null poleward of 60°. */
export function deepHeat(lat: number): number | null {
  const row = DEEP_HEAT.find(([c]) => lat >= c - 1 && lat < c + 1);
  return row ? row[1] : null;
}
const upper = Uint8Array.from(atob(UPPER_TEMP), (c) => c.charCodeAt(0));
/** Upper-atmosphere temperature, K; null where nothing was measured. */
export function upperTemp(lon: number, lat: number): number | null {
  const x = Math.floor(((((lon + 180) % 360) + 360) % 360) / 2), y = Math.min(89, Math.max(0, Math.floor((lat + 90) / 2)));
  const b = upper[y * 180 + x];
  return b ? 500 + 4 * (b - 1) : null;
}

export interface Measure {
  id: string; label: string; short: string; unit: string; when: string;
  domain: [number, number];
  /** Low to high. */
  ramp: RGB[];
  value: (lon: number, lat: number) => number | null;
  digits: number;
  /** Cells computed across and down; `smooth` blends between them (no gaps in the data). */
  grid: [number, number]; smooth: boolean;
  note: string;
}
const link = (url: string, text: string) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
export const MEASURES: Measure[] = [
  {
    id: 'field', label: 'Magnetic field strength', short: 'Magnetic field', unit: 'gauss', when: 'Juno, 2016–2021', domain: [0, 22], digits: 1,
    ramp: [[18, 16, 60], [48, 52, 150], [70, 120, 215], [130, 190, 240], [235, 248, 255]],
    value: fieldStrength, grid: [180, 90], smooth: true,
    note: `Strength at the 1-bar level (about the cloud tops) in the JRM33 model, built from Juno’s magnetometer. Earth’s surface field is 0.25 to 0.65 gauss. The bright patch just south of the equator near 85°W is the “Great Blue Spot”: a knot of field, invisible to the eye. Source: ${link('https://doi.org/10.1029/2021JE007055', 'Connerney et al. 2022')}.`,
  },
  {
    id: 'heat', label: 'Heat below the clouds', short: 'Microwave brightness', unit: 'K', when: 'Juno, average of orbits 1–61 (2016–2024)', domain: [800, 860], digits: 0,
    ramp: [[45, 14, 20], [120, 35, 30], [205, 85, 35], [250, 165, 75], [255, 240, 205]],
    value: (_lon, lat) => deepHeat(lat), grid: [1, 180], smooth: false,
    note: `How brightly each band glows at 0.6 GHz, Juno’s deepest-seeing microwave channel (far below the clouds). It is not a thermometer reading: ammonia soaks up microwaves, so a dim band can be cooler or just richer in ammonia. Averaged around the planet, so it only varies with latitude; not published poleward of 60°. Source: ${link('https://zenodo.org/records/24273635', 'Zhang et al., Zenodo')} (CC BY 4.0).`,
  },
  {
    id: 'upper', label: 'Upper atmosphere temperature', short: 'Upper atmosphere', unit: 'K', when: 'one night, 25 Jan 2017', domain: [500, 1300], digits: 0,
    ramp: [[40, 14, 60], [110, 35, 120], [190, 65, 140], [245, 140, 160], [255, 235, 225]],
    value: upperTemp, grid: [180, 90], smooth: false,
    note: `Temperature of the glowing H₃⁺ gas hundreds of km above the clouds. Measured from Earth with the Keck II telescope in Hawaii, not by a spacecraft. Blank areas (two thirds of the planet) were not measured. A pulse of solar wind had just hit, so it was hotter than usual. Source: ${link('https://zenodo.org/records/14061030', 'O’Donoghue et al. 2025, Zenodo')} (CC BY 4.0).`,
  },
];
export const measureById = (id: string) => MEASURES.find((m) => m.id === id);

export function rampColor(m: Measure, v: number): RGB {
  const x = Math.max(0, Math.min(1, (v - m.domain[0]) / (m.domain[1] - m.domain[0]))) * (m.ramp.length - 1), i = Math.min(m.ramp.length - 2, Math.floor(x));
  return [0, 1, 2].map((k) => Math.round(m.ramp[i][k] + (m.ramp[i + 1][k] - m.ramp[i][k]) * (x - i))) as RGB;
}
/** Colors for every cell, north first, clear where nothing was measured. */
export function measurePixels(m: Measure): Uint8ClampedArray<ArrayBuffer> {
  const [w, h] = m.grid, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = m.value(((x + 0.5) / w) * 360 - 180, 90 - ((y + 0.5) / h) * 180);
    if (v != null) out.set([...rampColor(m, v), 255], (y * w + x) * 4);
  }
  return out;
}
export function paintMeasure(m: Measure): HTMLCanvasElement {
  const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const cells = make(...m.grid), out = make(1440, 720), g = out.getContext('2d')!;
  cells.getContext('2d')!.putImageData(new ImageData(measurePixels(m), ...m.grid), 0, 0);
  g.imageSmoothingEnabled = m.smooth;
  g.imageSmoothingQuality = 'high';
  g.drawImage(cells, 0, 0, 1440, 720);
  return out;
}
export const measureLegend = (m: Measure) =>
  `<div class="legend-item"><b>${m.short} <span class="dim">(${m.unit})</span></b><div class="ramp" style="background:linear-gradient(90deg,${m.ramp.map((c) => `rgb(${c})`).join(',')})"></div><div class="ramp-labels"><span>${m.domain[0]}</span><span>${(m.domain[0] + m.domain[1]) / 2}</span><span>${m.domain[1]}</span></div><div class="dim">${m.when}</div></div>`;
export const linesLegend = () =>
  `<div class="legend-item"><b>Magnetic field lines</b><div class="chips">${SHELLS.map(([L, c]) => `<span><i style="background:rgb(${c})"></i>${L}</span>`).join('')}<span>reach, Jupiter radii from center</span></div></div>`;

// ---------------------------------------------------------------- cloud maps
export const HUBBLE_CREDIT = 'NASA/ESA Hubble, OPAL program (PI: Simon, GO13937), STScI';
/** The map taken closest to a moment. */
export const nearestMap = (t: number) => CLOUD_MAPS.reduce((a, b) => (Math.abs(Date.parse(b.date) - t) < Math.abs(Date.parse(a.date) - t) ? b : a));
export { CLOUD_MAPS };

// ---------------------------------------------------------------- the Galileo probe's readings
type ProbeRow = (typeof PROBE)[number];
export const fmtNum = (v: number) => {
  if (v >= 100) return String(Math.round(v));
  if (v >= 0.01) return String(+v.toPrecision(3));
  const e = Math.floor(Math.log10(v)), sup = [...String(e)].map((c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]).join('');
  return `${(v / 10 ** e).toFixed(1)}×10${sup}`;
};
const W = 288, TOP = 30, H = 210, LEFT = 34, GAP = 12, PW = (W - LEFT - GAP * 2 - 6) / 3, ALT: [number, number] = [-150, 1050];
const yOf = (alt: number) => TOP + ((ALT[1] - alt) / (ALT[1] - ALT[0])) * H;
interface Panel { name: string; unit: string; col: 1 | 2 | 3; ticks: [number, string][]; pos: (v: number) => number }
const logPos = (a: number, b: number) => (v: number) => (Math.log10(v) - a) / (b - a);
const PANELS: Panel[] = [
  { name: 'Temperature', unit: 'K', col: 2, pos: (v) => v / 1000, ticks: [[0, '0'], [500, '500'], [1000, '1000']] },
  { name: 'Pressure', unit: 'bar', col: 1, pos: logPos(-10, 2), ticks: [[1e-8, '10⁻⁸'], [1e-4, '10⁻⁴'], [1, '1']] },
  { name: 'Density', unit: 'kg/m³', col: 3, pos: logPos(-11, 1), ticks: [[1e-9, '10⁻⁹'], [1e-5, '10⁻⁵'], [1e-1, '0.1']] },
];
const xOf = (p: Panel, i: number, v: number) => LEFT + i * (PW + GAP) + p.pos(v) * PW;
export const probeAt = (alt: number): ProbeRow => PROBE.reduce((a, b) => (Math.abs(b[0] - alt) < Math.abs(a[0] - alt) ? b : a));
const readout = (r: ProbeRow) => `<b>${Math.abs(r[0]) < 1 ? 'At' : `${Math.abs(r[0]).toFixed(0)} km ${r[0] < 0 ? 'below' : 'above'}`} the 1-bar level</b><br>${Math.round(r[2])} K (${Math.round(r[2] - 273.15)} °C) · ${fmtNum(r[1])} bar · ${fmtNum(r[3])} kg/m³`;
/** Temperature, pressure and density against height: three charts sharing one height axis. */
export function probeChart(): string {
  const panels = PANELS.map((p, i) => {
    const x0 = LEFT + i * (PW + GAP);
    return `<text x="${x0}" y="11" class="t">${p.name}</text><text x="${x0}" y="22">${p.unit}</text>
      ${p.ticks.map(([v, l], k) => `<line x1="${xOf(p, i, v)}" x2="${xOf(p, i, v)}" y1="${TOP}" y2="${TOP + H}" class="g"/><text x="${xOf(p, i, v)}" y="${TOP + H + 12}" text-anchor="${k === p.ticks.length - 1 && i === 0 ? 'end' : 'middle'}">${l}</text>`).join('')}
      <polyline points="${PROBE.map((r) => `${xOf(p, i, r[p.col]).toFixed(1)},${yOf(r[0]).toFixed(1)}`).join(' ')}"/>
      <circle r="4" cx="${x0}" cy="0" data-i="${i}" visibility="hidden"/>`;
  }).join('');
  const table = [1000, 500, 200, 50, 0, -50, -132].map(probeAt);
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" id="probe-svg" role="img" aria-label="Temperature, pressure and density measured by the Galileo probe from 1,029 km above to 133 km below the 1-bar level">
      ${[1000, 750, 500, 250, 0].map((a) => `<line x1="${LEFT}" x2="${W - 6}" y1="${yOf(a)}" y2="${yOf(a)}" class="${a ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${yOf(a) + 3}" text-anchor="end">${a}</text>`).join('')}
      ${panels}<line id="probe-cross" x1="${LEFT}" x2="${W - 6}" y1="0" y2="0" class="c" visibility="hidden"/>
    </svg>
    <p class="hint" id="probe-read">${readout(probeAt(0))}</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>km</th><th>K</th><th>bar</th><th>kg/m³</th></tr>${table.map((r) => `<tr><td>${Math.round(r[0])}</td><td>${Math.round(r[2])}</td><td>${fmtNum(r[1])}</td><td>${fmtNum(r[3])}</td></tr>`).join('')}</table></details>
    <p class="hint">Height in km above the 1-bar level (the brighter line, Jupiter’s stand-in for a surface). Move over the chart to read values. The probe fell for 61 minutes on 7 Dec 1995 at 6.4°N and stopped answering at 22 bar. One place, one day: it happened to fall into an unusually dry, clear spot. Source: ${link('https://atmos.nmsu.edu/PDS/data/gp_0001/', 'Galileo Probe ASI, NASA PDS')}.</p>`;
}
export function wireProbeChart(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('#probe-svg'), read = root.querySelector<HTMLElement>('#probe-read'), line = root.querySelector<SVGLineElement>('#probe-cross');
  if (!svg || !read || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), y = ((e.clientY - box.top) / box.height) * (TOP + H + 18);
    const r = probeAt(ALT[1] - ((y - TOP) / H) * (ALT[1] - ALT[0])), py = String(yOf(r[0]));
    line.setAttribute('y1', py); line.setAttribute('y2', py); line.setAttribute('visibility', 'visible');
    svg.querySelectorAll('circle').forEach((c, i) => { c.setAttribute('cx', String(xOf(PANELS[i], i, r[PANELS[i].col]))); c.setAttribute('cy', py); c.setAttribute('visibility', 'visible'); });
    read.innerHTML = readout(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}
