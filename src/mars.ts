// Mars: its patchy magnetic field, weather by date (temperature, pressure, dust, frost), what lies in the ground, marsquakes,
// the air landers fell through and Curiosity's weather. Data is baked by scripts/gen-mars.py. No map drawing here; see main.ts.
// Longitudes are east positive; latitudes planetocentric; the big tables are fetched when Mars is opened (loadMars).
import { shadowExtra } from './shadows';
import { bubbleDrawing } from './bubble';
import { RE_KM, type Vec } from './geomagnetic';
import { link, type Drawing, type Extra, type GiantLine, type LL, type Measure, type RGB, type World } from './giants';
import { withHeight } from './small';
import { fmtNum } from './jupiter';
import { FLIGHTS } from './ingenuity.gen';
import { splitDateLine } from './magnetosphere';
import { DUST_LS, DUST_MEAN, DUST_SOLS, DUST_USUAL, LAYOUT, LOOPS, PROFILES } from './mars.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, HOUR = 3600_000, DAY = 86400_000, KM = 3389.5;
const mod = (x: number, n: number) => ((x % n) + n) % n;
const lon180 = (x: number) => mod(x + 180, 360) - 180;
const dayText = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------- the calendar and the sun (Allison & McEwen 2000)
export const SOL = 88775244;
export interface MarsTime {
  /** Season: degrees around the sun since the north's spring began (0 to 360). */
  ls: number;
  /** Mars years counted from April 1955. */
  year: number;
  /** Longitude where it is noon by the sun. */
  noon: number;
}
export function marsTime(t: number): MarsTime {
  const d = (t + 69184) / DAY + 2440587.5 - 2451545; // `full` below passes 0 as Mars year 24 begins. Days of dynamical time since 2000; 69.184 s ahead of UTC since 2017, a few less before
  const m = (19.3871 + 0.52402073 * d) * RAD, mean = 270.3871 + 0.524038496 * d;
  const pull = [[0.0071, 2.2353, 49.409], [0.0057, 2.7543, 168.173], [0.0039, 1.1177, 191.837], [0.0037, 15.7866, 21.736], [0.0021, 2.1354, 15.704], [0.002, 2.4694, 95.528], [0.0018, 32.8493, 49.095]]
    .reduce((s, [a, tau, phase]) => s + a * Math.cos(((360 / 365.25) * d / tau + phase) * RAD), 0);
  const center = (10.691 + 3e-7 * d) * Math.sin(m) + 0.623 * Math.sin(2 * m) + 0.05 * Math.sin(3 * m) + 0.005 * Math.sin(4 * m) + 0.0005 * Math.sin(5 * m) + pull;
  const full = mean + center, ls = mod(full, 360), a = ls * RAD;
  const early = 2.861 * Math.sin(2 * a) - 0.071 * Math.sin(4 * a) + 0.002 * Math.sin(6 * a) - center; // degrees the sun is ahead of the clock
  const clock = mod((d - 4.5) / 1.0274912517 + 44796 - 0.0009626, 1) * 360; // on the prime meridian, 180 = noon
  return { ls, year: 24 + Math.floor(full / 360), noon: lon180(180 - clock - early) };
}
/** When Mars year 24 began, which the dust maps count from. */
export const MY24 = Date.parse('1998-07-14T21:40Z');
const solTime = (sols: number) => MY24 + sols * SOL;
const SEASONS = ['northern spring', 'northern summer', 'northern autumn', 'northern winter'];
export const seasonText = (t: number) => { const { ls, year } = marsTime(t), q = Math.floor(ls / 90); return `${SEASONS[q]}, southern ${SEASONS[(q + 2) % 4].slice(9)} (season ${ls.toFixed(0)}° of 360, Mars year ${year})`; };

// ---------------------------------------------------------------- the tables fetched when Mars is opened
export type WeatherRow = [t: number, low: number | null, high: number | null, pa: number | null];
let maps: Uint8Array | null = null, weather: Uint8Array | null = null, rover: WeatherRow[] | null = null;
export const setMarsTables = (m: Uint8Array | null, w: Uint8Array | null, r: WeatherRow[] | null) => { maps = m; weather = w; rover = r; };
let asked: Promise<void> | null = null;
export function loadMars(): Promise<void> {
  const bytes = async (url: string, size: number) => {
    const res = await fetch(url), b = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    if (b?.length !== size) throw new Error(`${url}: HTTP ${res.status}`); // a missing file can come back as the app's own page
    return b;
  };
  return (asked ??= Promise.all([
    bytes('/mars/maps.bin', 3 * 180 * 360), bytes('/mars/weather.bin', LAYOUT.dust + DUST_SOLS.length * 36 * 36),
    fetch('/api/mars-weather').then((r) => (r.ok ? r.json() : null)).then((d) => (d?.rows as WeatherRow[]) ?? null).catch(() => null),
  ]).then(([m, w, r]) => setMarsTables(m, w, r)).catch((e) => { asked = null; throw e; }));
}
export const marsReady = () => !!maps && !!weather;

const cell = (n: number, x: number) => Math.min(n - 1, Math.max(0, Math.floor(x)));
/** One of the fixed 1° maps (0 field, 1 water, 2 crust), as stored. */
const fixed = (k: number, lon: number, lat: number) => (maps ? maps[(k * 180 + cell(180, 90 - lat)) * 360 + cell(360, mod(lon + 180, 360))] : null);
/** Blend the four nearest cells of a table 36 rows down and `cols` across, whose first column is centered on `first`. */
function between(lon: number, lat: number, cols: number, first: number, at: (row: number, col: number) => number) {
  const x = mod(lon - first, 360) / (360 / cols), y = Math.max(0, Math.min(35, (90 - lat) / 5 - 0.5)), c = Math.floor(x), r = Math.min(34, Math.floor(y)), u = x - c, v = y - r;
  const line = (k: number) => at(k, c % cols) * (1 - u) + at(k, (c + 1) % cols) * u;
  return line(r) * (1 - v) + line(r + 1) * v;
}
/** Blend a table kept every 15° of season. */
function bySeason(ls: number, at: (s: number) => number) { const x = mod(ls, 360) / 15, a = Math.floor(x), f = x - a; return at(a % 24) * (1 - f) + at((a + 1) % 24) * f; }

export const groundField = (lon: number, lat: number) => { const v = fixed(0, lon, lat); return v == null ? null : 16000 * (v / 255) ** 2; };
export const water = (lon: number, lat: number) => { const v = fixed(1, lon, lat); return v ? (v - 1) / 5 : null; };
export const crust = (lon: number, lat: number) => { const v = fixed(2, lon, lat); return v == null ? null : v / 2; };
/** Ground temperature in °C at a moment of a typical year. */
export function groundTemp(lon: number, lat: number, t: number): number | null {
  if (!weather) return null;
  const { ls, noon } = marsTime(t), h = mod((lon - noon) / 30 + 6, 12), a = Math.floor(h), f = h - a, w = weather;
  const at = (s: number, hour: number) => between(lon, lat, 72, -180, (r, c) => w[LAYOUT.temp + ((s * 12 + (hour % 12)) * 36 + r) * 72 + c]);
  return bySeason(ls, (s) => at(s, a) * (1 - f) + at(s, a + 1) * f) * 0.7 + 140 - 273.15;
}
/** Air pressure on the ground, Pa, averaged over the day. */
export const pressure = (lon: number, lat: number, ls: number) => (weather ? bySeason(ls, (s) => between(lon, lat, 72, -180, (r, c) => weather![LAYOUT.press + (s * 36 + r) * 72 + c])) * 5 : null);

/** Which dust map to show: its number, or below zero the usual dust for a season (-1 = season 0°, -2 = 15°…). */
export function dustFrame(t: number): number {
  const s = (t - MY24) / SOL, i = Math.round((s - DUST_SOLS[0]) / 5);
  return i >= 0 && i < DUST_SOLS.length ? i : -1 - (Math.round(marsTime(t).ls / 15) % 24);
}
export function dust(lon: number, lat: number, frame: number): number | null {
  if (!weather) return null;
  const at = frame >= 0 ? LAYOUT.dust + frame * 1296 : LAYOUT.usual + (-1 - frame) * 1296;
  return between(lon, lat, 36, -177.5, (r, c) => 6 * (weather![at + r * 36 + c] / 255) ** 2);
}
const FIRST_DUST = solTime(DUST_SOLS[0]), LAST_DUST = solTime(DUST_SOLS[DUST_SOLS.length - 1]);

// ---------------------------------------------------------------- measured maps
const OPENMARS = `${link('https://doi.org/10.21954/ou.rd.24573205', 'OpenMARS')} (CC BY 4.0)`;
const MEASURES: Measure[] = [
  {
    id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'at the selected hour, in a typical year', domain: [-130, 30], digits: 0,
    ramp: [[30, 18, 70], [70, 50, 150], [150, 70, 160], [225, 100, 110], [250, 170, 90], [255, 240, 190]],
    frame: (t) => Math.round(t / HOUR), value: (lon, lat, f = 0) => groundTemp(lon, lat, f * HOUR), grid: [144, 72], smooth: true,
    note: `The hot patch follows the noon sun: step the time by an hour to watch it move. The thin air holds little heat, so the ground can swing by 80 °C or more between day and night. Not measured hour by hour: it is a weather model steered by spacecraft readings, for the year 2013–2015, which had no planet-wide storm. Source: ${OPENMARS}.`,
  },
  {
    id: 'dust', label: 'Dust in the air', short: 'Dust', unit: 'optical depth', when: 'nearest map, one every 5 Mars days', domain: [0, 3], digits: 1,
    ramp: [[40, 26, 20], [110, 62, 34], [185, 105, 50], [235, 165, 90], [255, 236, 200]],
    whenAt: (t) => { const f = dustFrame(t); return f >= 0 ? `around ${dayText(solTime(DUST_SOLS[f]))}` : `usual for the season (maps run ${dayText(FIRST_DUST)} to ${dayText(LAST_DUST)})`; },
    frame: dustFrame, value: (lon, lat, f = 0) => dust(lon, lat, f), grid: [144, 72], smooth: true,
    note: `How much dust hangs over each place. At 1, about a third of the sun’s direct light gets through; at 3, a twentieth. From Mars Reconnaissance Orbiter readings, with a weather model filling the gaps. Try the storms under “Dust and planet-wide storms” below. Source: ${OPENMARS}.`,
  },
  {
    id: 'pressure', label: 'Air pressure', short: 'Air pressure', unit: 'Pa', when: 'for the season, daily average', domain: [100, 1200], digits: 0,
    ramp: [[14, 24, 50], [30, 70, 130], [60, 130, 190], [140, 200, 220], [240, 250, 245]],
    frame: (t) => Math.round(marsTime(t).ls / 5) % 72, value: (lon, lat, f = 0) => pressure(lon, lat, f * 5), grid: [144, 72], smooth: true,
    note: `Highest in the deep Hellas basin, lowest on the volcanoes. Earth’s is about 101,000 Pa at sea level. The whole planet’s pressure rises and falls by about a quarter over the year, as part of the air itself freezes onto whichever pole is in winter. Below 611 Pa liquid water can’t exist. Source: ${OPENMARS}.`,
  },
  {
    id: 'field', label: 'Magnetic field strength', short: 'Magnetic field', unit: 'nT', when: 'Mars Global Surveyor, 1997–2006', domain: [0, 2000], digits: 0,
    ramp: [[18, 16, 60], [48, 52, 150], [70, 120, 215], [130, 190, 240], [235, 248, 255]],
    value: groundField, grid: [360, 180], smooth: true,
    note: `Mars has no planet-wide field now. What is left is frozen into old rock, mostly in the south: a record of a field that died about 4 billion years ago. Big later impacts such as Hellas wiped it out. The color stops at 2,000 nT; the strongest spot has about 12,800, still a fraction of Earth’s 25,000 to 65,000. Worked out for the ground from readings in orbit, so small patches are missed: InSight measured about 2,000 nT where it landed, far more than shown there. Source: ${link('https://zenodo.org/records/3876495', 'Morschhauser et al. 2014, Zenodo')} (CC BY 4.0).`,
  },
  {
    id: 'water', label: 'Water in the soil', short: 'Water', unit: '% of weight', when: 'Trace Gas Orbiter, since 2018', domain: [0, 20], digits: 1,
    ramp: [[60, 40, 20], [110, 95, 70], [90, 140, 160], [80, 180, 230], [220, 245, 255]],
    value: water, grid: [360, 180], smooth: false,
    note: `In the top meter, as ice or locked in minerals; worked out from neutrons knocked out of the ground by cosmic rays. Only published between 50° north and south. Nearer the poles there is far more, as nearly pure ice. Source: ${link('https://zenodo.org/records/6282972', 'Malakhov et al. 2022, Zenodo')} (CC BY 4.0).`,
  },
  {
    id: 'crust', label: 'Crust thickness', short: 'Crust', unit: 'km', when: 'from gravity and height maps', domain: [0, 110], digits: 0,
    ramp: [[20, 40, 40], [30, 90, 85], [90, 150, 100], [190, 200, 110], [255, 245, 200]],
    value: crust, grid: [360, 180], smooth: true,
    note: `How deep the crust goes before the denser mantle. Thin under the northern plains and the Hellas basin, thick under the south and the Tharsis volcanoes. A model: gravity shows where it is thicker or thinner, but not the average, assumed here to be 60 km. Source: ${link('https://zenodo.org/records/16751835', 'Broquet et al. 2025, Zenodo')} (CC BY 4.0).`,
  },
];

// ---------------------------------------------------------------- loops of magnetic field
const LOOP_RGB: [number, RGB][] = [[250, [255, 120, 90]], [600, [255, 200, 90]], [Infinity, [90, 200, 255]]];
let loopLines: GiantLine[] | null = null;
export const marsLoops = () => (loopLines ??= LOOPS.map((l) => {
  const top = Math.max(...l.map((p) => p[2]));
  return { path: l.map(([lon, lat, km]): Vec => [lon, lat, (km / KM) * RE_KM * 1000]), ground: splitDateLine(l.map((p): LL => [p[0], p[1]])), color: LOOP_RGB.find(([h]) => top <= h)![1], shell: top };
}));

// ---------------------------------------------------------------- marsquakes
/** [name, when, latitude, longitude, degrees from InSight, how sure the direction is (±°)]. Drilleau et al. 2022, tables 1 and 3 (classical). */
const QUAKES: [string, string, number, number, number, number][] = [
  ['S0154a', '2019-05-04', 5.4, 165.02, 29.3, 56], ['S0173a', '2019-05-23', 4.8, 165.42, 29.7, 16], ['S0185a', '2019-06-05', 42.23, 90.04, 55.1, 14], ['S0235b', '2019-07-26', 14.13, 163.53, 29.1, 18],
  ['S0325a', '2019-10-26', -19, 170.06, 41.1, 17], ['S0407a', '2020-01-19', 9.11, 162.94, 27.5, 25], ['S0409d', '2020-01-21', 7.89, 165.11, 29.5, 59], ['S0474a', '2020-03-28', 23.75, 143.49, 20.5, 49],
  ['S0484b', '2020-04-07', 12.47, 165.13, 30.2, 34], ['S0784a', '2021-02-09', -1.26, 164.49, 29.4, 17], ['S0802a', '2021-02-28', 6.34, 163.69, 28, 20], ['S0809a', '2021-03-07', 5.78, 165.31, 29.6, 15],
  ['S0820a', '2021-03-18', 6.88, 164.87, 29.2, 18], ['S0861a', '2021-04-29', 37.31, 86.83, 55.1, 15], ['S0864a', '2021-05-02', 4.91, 164.82, 29.1, 27], ['S0916d', '2021-06-25', 13.15, 163.69, 29, 25], ['S0918a', '2021-06-27', -12.38, 141.25, 17.6, 91],
];
/** [when, latitude, longitude, text]. The largest quake and one impact are placed by their published distance and direction from InSight; the other impact by HiRISE. */
const SPECIAL: [string, number, number, string, RGBA4, string][] = [
  ['2022-05-04', -3, 171.9, 'Largest marsquake', [255, 90, 70, 255], '<b>The largest marsquake recorded</b> <span class="dim">S1222a · 4 May 2022</span><br>Magnitude 4.7. No fresh crater was found, so it came from inside Mars.'],
  ['2021-12-24', 35.1, 189.8 - 360, 'Impact, 2021', [255, 240, 150, 255], '<b>A meteoroid hit here</b> <span class="dim">24 Dec 2021</span><br>InSight felt it as a magnitude 4 quake. The new crater is 150 m wide, with chunks of ice thrown out around it.'],
  ['2021-09-18', 38.6, 280.2 - 360, 'Impact, 2021', [255, 240, 150, 255], '<b>A meteoroid hit here</b> <span class="dim">18 Sep 2021</span><br>Felt by InSight from the far side of the planet, 126° away.'],
];
const QUAKE: RGBA4 = [255, 140, 90, 200];
function quakes(t: number): Drawing {
  const past = (d: string) => Date.parse(d) <= t;
  const tip = (q: (typeof QUAKES)[number]) => `<b>Marsquake</b> <span class="dim">${q[0]} · ${dayText(Date.parse(q[1]))}</span><br>${Math.round(q[4] * 59.2 / 10) * 10} km from InSight. ${q[5] > 45 ? 'Its direction is poorly known, so it could be far from here.' : `Its direction is good to about ${q[5]}°.`}`;
  return {
    dots: [...QUAKES.filter((q) => past(q[1])).map((q) => ({ lon: q[3], lat: q[2], color: (q[5] > 45 ? [255, 140, 90, 90] : QUAKE) as RGBA4, radius: 4.5, tip: tip(q) })),
      ...SPECIAL.filter((s) => past(s[0])).map(([, lat, lon, , color, text]) => ({ lon, lat, color, radius: 7, tip: text }))],
    labels: SPECIAL.filter((s) => past(s[0])).map(([, lat, lon, text, color]) => ({ lon, lat, text, color })),
  };
}

// ---------------------------------------------------------------- winter frost
/** How far toward the equator the dry-ice frost reaches at a longitude: latitude north or south, or null when there is none. */
export function frostEdge(lon: number, north: boolean, ls: number): number | null {
  if (!weather) return null;
  const v = bySeason(ls, (s) => weather![LAYOUT.frost + (s * 2 + (north ? 0 : 1)) * 72 + (Math.round(mod(lon + 180, 360) / 5) % 72)]) / 2;
  return v > 88 ? null : north ? v : -v;
}
const FROST: RGBA4 = [225, 245, 255, 230];
function frost(t: number): Drawing {
  const { ls } = marsTime(t), ground: NonNullable<Drawing['ground']> = [];
  for (const north of [true, false]) {
    let run: LL[] = [];
    const end = () => { if (run.length > 1) ground.push({ path: run, color: FROST, width: 2.2, tip: `<b>Edge of the winter frost</b><br>Poleward of here the ground is covered in frozen carbon dioxide (dry ice).` }); run = []; };
    for (let lon = -180; lon <= 180; lon += 5) { const lat = frostEdge(lon, north, ls); if (lat == null) end(); else run.push([lon, lat]); }
    end();
  }
  return { ground };
}
const meanEdge = (north: boolean, ls: number) => { let s = 0; for (let lon = -180; lon < 180; lon += 5) s += Math.abs(frostEdge(lon, north, ls) ?? 90); return s / 72; };
function frostNote(t: number) {
  const { ls } = marsTime(t), say = (n: boolean) => { const e = meanEdge(n, ls); return e > 87 ? `none ${n ? 'in the north' : 'to speak of in the south'}` : `down to about ${e.toFixed(0)}°${n ? 'N' : 'S'}`; };
  return `It is ${seasonText(t)}. ${weather ? `Frost now: ${say(true)}, ${say(false)}. ` : ''}In winter it gets so cold that the air itself, carbon dioxide, freezes onto the ground. The permanent caps underneath, mostly water ice, are smaller. For a typical year, from a model steered by spacecraft readings. Source: ${OPENMARS}.`;
}

// ---------------------------------------------------------------- the bubble the solar wind makes
/** Distance from the planet's center at an angle from the sun, for a curve given around a focus toward the sun (all in Mars radii). */
export function conic(focus: number, e: number, l: number) {
  return (theta: number) => {
    let a = 0, b = e >= 1 ? Math.acos(-1 / e) - 1e-6 : Math.PI;
    const point = (p: number): LL => { const r = l / (1 + e * Math.cos(p)); return [focus + r * Math.cos(p), r * Math.sin(p)]; };
    for (let i = 0; i < 50; i++) { const p = (a + b) / 2, [x, y] = point(p); if (Math.atan2(y, x) < theta) a = p; else b = p; }
    return Math.hypot(...point((a + b) / 2));
  };
}
export const WIND_LEGEND = '<span><i style="background:rgb(90,180,255)"></i>where the solar wind is turned aside</span><span><i style="background:rgb(255,170,90)"></i>bow shock</span>';
/** Vignes et al. 2000, from Mars Global Surveyor. */
export const BUBBLE = { edge: conic(0.78, 0.9, 0.96), shock: conic(0.64, 1.03, 2.04) };

// ---------------------------------------------------------------- charts
const W = 288, LEFT = 34, RIGHT = 8;
/** Follow the pointer: `at` is given the place along the chart (0 to W) and says where to put the line, and the text. */
export function wireAcross(root: ParentNode, at: (x: number) => [number, string]) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !out || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), [x, text] = at(((e.clientX - box.left) / box.width) * W);
    line.setAttribute('x1', String(x)); line.setAttribute('x2', String(x)); line.setAttribute('visibility', 'visible');
    out.innerHTML = text;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}
export const timeAxis = (from: number, to: number) => ({
  x: (t: number) => LEFT + ((t - from) / (to - from)) * (W - LEFT - RIGHT),
  t: (x: number) => from + ((Math.max(LEFT, Math.min(W - RIGHT, x)) - LEFT) / (W - LEFT - RIGHT)) * (to - from),
});
export const years = (ax: ReturnType<typeof timeAxis>, list: number[], y: number) => list.map((v) => `<text x="${ax.x(Date.UTC(v, 0, 1))}" y="${y}" text-anchor="middle">${v}</text>`).join('');

const DTOP = 26, DH = 92, DMAX = 5, dAxis = timeAxis(Date.UTC(2006, 0, 1), Date.UTC(2021, 6, 1)), dy = (v: number) => DTOP + (1 - v / DMAX) * DH;
const usualAt = (ls: number) => bySeason(ls, (s) => DUST_USUAL[s]);
const peak = (from: string, to: string) => DUST_SOLS.reduce((b, s, i) => (solTime(s) > Date.parse(from) && solTime(s) < Date.parse(to) && (b < 0 || DUST_MEAN[i] > DUST_MEAN[b]) ? i : b), -1);
/** The two planet-wide storms in the record, at their worst. */
export const STORMS = [peak('2007-05-01', '2008-01-01'), peak('2018-05-01', '2019-01-01')].map((i) => solTime(DUST_SOLS[i]));
export function dustAt(t: number) {
  const i = Math.max(0, Math.min(DUST_SOLS.length - 1, Math.round(((t - MY24) / SOL - DUST_SOLS[0]) / 5)));
  return { i, text: `<b>${dayText(solTime(DUST_SOLS[i]))}</b>: ${DUST_MEAN[i].toFixed(1)} · usual for the season ${usualAt(DUST_LS[i]).toFixed(1)}` };
}
export function dustChart(): string {
  const line = (v: (i: number) => number) => DUST_SOLS.map((s, i) => `${dAxis.x(solTime(s)).toFixed(1)},${dy(Math.min(DMAX, v(i))).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${DTOP + DH + 18}" class="chart-svg" role="img" aria-label="Dust averaged over Mars, 2006 to 2021: a rise every southern spring and summer, and two planet-wide storms, in 2007 and 2018">
      <text x="${LEFT}" y="11" class="t">Dust, planet average <tspan class="u">optical depth</tspan></text>
      ${[0, 1, 2, 3, 4, 5].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${dy(v)}" y2="${dy(v)}" class="g"/><text x="${LEFT - 4}" y="${dy(v) + 3}" text-anchor="end">${v}</text>`).join('')}
      <polyline points="${line((i) => usualAt(DUST_LS[i]))}" class="other"/><polyline points="${line((i) => DUST_MEAN[i])}" style="stroke-width:1.5"/>
      ${STORMS.map((t) => `<text x="${dAxis.x(t)}" y="${dy(DUST_MEAN[dustAt(t).i]) - 5}" text-anchor="middle">${new Date(t).getUTCFullYear()}</text>`).join('')}
      ${years(dAxis, [2008, 2012, 2016, 2020], DTOP + DH + 14)}<line class="c chart-cross" x1="0" x2="0" y1="${DTOP}" y2="${DTOP + DH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${dustAt(STORMS[1]).text}</p>
    <p class="jumps">${STORMS.map((t) => `<button class="link" data-jump="${t}" data-measure="dust">See the ${new Date(t).getUTCFullYear()} storm at its worst (${dayText(t)})</button>`).join(' ')}</p>
    <p class="hint">Move over the chart to read values. The gray line is a year without a planet-wide storm. The 2018 storm ended Opportunity’s mission: its solar panels went dark. Such storms come every few years, always in the south’s spring or summer, and nobody can predict which years. Source: ${OPENMARS}.</p>`;
}

type Profile = (typeof PROFILES)[string];
const DOWN: [string, string, string][] = [['curiosity', 'Curiosity', '6 Aug 2012, afternoon, 4.6°S'], ['phoenix', 'Phoenix', '25 May 2008, afternoon, 68°N'], ['pathfinder', 'Pathfinder', '4 Jul 1997, before dawn, 19°N'], ['viking2', 'Viking 2', '3 Sep 1976, morning, 48°N'], ['viking1', 'Viking 1', '20 Jul 1976, afternoon, 22°N']];
const PTOP = 30, PH = 190, GAP = 12, PW = (W - LEFT - GAP * 2 - 6) / 3, TOPKM = 120, py = (km: number) => PTOP + (1 - km / TOPKM) * PH;
const log = (a: number, b: number) => (v: number) => (Math.log10(v) - a) / (b - a);
const PANELS = [
  { name: 'Temperature', unit: '°C', col: 1, pos: (v: number) => (v - 93.15) / 160, ticks: [[123.15, '−150'], [173.15, '−100'], [223.15, '−50']] as [number, string][] },
  { name: 'Pressure', unit: 'Pa', col: 2, pos: log(-5, 3), ticks: [[1e-4, '10⁻⁴'], [1e-1, '0.1'], [100, '100']] as [number, string][] },
  { name: 'Density', unit: 'kg/m³', col: 3, pos: log(-9, -1), ticks: [[1e-8, '10⁻⁸'], [1e-5, '10⁻⁵'], [1e-2, '0.01']] as [number, string][] },
];
const px = (i: number, v: number) => LEFT + i * (PW + GAP) + PANELS[i].pos(v) * PW;
const readDown = (r: Profile[number]) => `<b>${r[0]} km up</b><br>${Math.round(r[1] - 273.15)} °C · ${fmtNum(r[2])} Pa · ${fmtNum(r[3])} kg/m³`;
export function downChart(): string {
  const line = (k: string, i: number) => `<polyline data-line="${k}" class="${k === DOWN[0][0] ? '' : 'other'}" points="${PROFILES[k].map((r) => `${px(i, r[PANELS[i].col]).toFixed(1)},${py(r[0]).toFixed(1)}`).join(' ')}"/>`;
  return `<label class="pl">Lander <select class="down-pick" aria-label="Lander">${DOWN.map(([k, name]) => `<option value="${k}">${name}</option>`).join('')}</select></label>
    <p class="hint down-when">${DOWN[0][2]}</p>
    <svg viewBox="0 0 ${W} ${PTOP + PH + 18}" class="chart-svg" role="img" aria-label="Temperature, pressure and density of the air by height, measured by five landers on their way down">
      ${[0, 30, 60, 90, 120].map((k) => `<line x1="${LEFT}" x2="${W - 6}" y1="${py(k)}" y2="${py(k)}" class="${k ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${py(k) + 3}" text-anchor="end">${k}</text>`).join('')}
      ${PANELS.map((p, i) => `<text x="${LEFT + i * (PW + GAP)}" y="11" class="t">${p.name}</text><text x="${LEFT + i * (PW + GAP)}" y="22">${p.unit}</text>
      ${p.ticks.map(([v, l]) => `<line x1="${px(i, v)}" x2="${px(i, v)}" y1="${PTOP}" y2="${PTOP + PH}" class="g"/><text x="${px(i, v)}" y="${PTOP + PH + 12}" text-anchor="middle">${l}</text>`).join('')}
      ${[...DOWN].reverse().map(([k]) => line(k, i)).join('')}`).join('')}<line x1="${LEFT}" x2="${W - 6}" y1="0" y2="0" class="c chart-cross" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readDown(PROFILES.curiosity[PROFILES.curiosity.length - 1])}</p>
    <details><summary>As a table</summary><table class="probe down-table">${downTable('curiosity')}</table></details>
    <p class="hint">Height in km. Each lander felt the air slow it down, which gives the density; pressure and temperature follow from that. Move over the chart to read the chosen one; the others are gray. Most lines stop where the parachute opened. Sources: NASA PDS (${link('https://doi.org/10.17189/1518944', 'Curiosity')}, ${link('https://atmos.nmsu.edu/PDS/data/PDS4/PHX/ase_bundle/', 'Phoenix')}, ${link('https://atmos.nmsu.edu/PDS/data/mpam_0001/', 'Pathfinder')}, ${link('https://atmos.nmsu.edu/data_and_services/atmospheres_data/MARS/viking/entry_profiles.html', 'Viking')}, whose recovered tables were never officially checked).</p>`;
}
const downTable = (k: string) => `<tr><th>km</th><th>°C</th><th>Pa</th><th>kg/m³</th></tr>${[110, 90, 70, 50, 30, 20, 10, 0].map((km) => PROFILES[k].find((r) => Math.abs(r[0] - km) <= 1)).filter((r) => !!r).map((r) => `<tr><td>${r[0]}</td><td>${Math.round(r[1] - 273.15)}</td><td>${fmtNum(r[2])}</td><td>${fmtNum(r[3])}</td></tr>`).join('')}`;
function wireDown(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross'), pick = root.querySelector<HTMLSelectElement>('.down-pick');
  if (!svg || !out || !line || !pick) return;
  pick.addEventListener('change', () => {
    svg.querySelectorAll<SVGPolylineElement>('[data-line]').forEach((p) => { const on = p.dataset.line === pick.value; p.setAttribute('class', on ? '' : 'other'); });
    // The chosen lines go on top, each within its own panel.
    svg.querySelectorAll<SVGPolylineElement>(`[data-line=${pick.value}]`).forEach((p) => svg.insertBefore(p, line));
    root.querySelector('.down-when')!.textContent = DOWN.find(([k]) => k === pick.value)![2];
    root.querySelector('.down-table')!.innerHTML = downTable(pick.value);
    out.innerHTML = readDown(PROFILES[pick.value][PROFILES[pick.value].length - 1]);
    line.setAttribute('visibility', 'hidden');
  });
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), km = (1 - (((e.clientY - box.top) / box.height) * (PTOP + PH + 18) - PTOP) / PH) * TOPKM;
    const r = PROFILES[pick.value].reduce((a, b) => (Math.abs(b[0] - km) < Math.abs(a[0] - km) ? b : a));
    line.setAttribute('y1', String(py(r[0]))); line.setAttribute('y2', String(py(r[0]))); line.setAttribute('visibility', 'visible');
    out.innerHTML = readDown(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

// Curiosity's weather, day by day.
const GALE: LL = [137.4, -4.7];
/** The reading nearest a moment, if there is one within `within` days. */
export function roverWeather(t: number, within = 3): WeatherRow | null {
  const r = rover?.length ? rover.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a)) : null;
  return r && Math.abs(r[0] - t) <= within * DAY ? r : null;
}
const deg = (v: number | null) => (v == null ? '?' : `${v}`.replace('-', '−'));
const readRover = (r: WeatherRow) => `<b>${dayText(r[0])}</b>: ${deg(r[1])} to ${deg(r[2])} °C · ${r[3] == null ? 'no pressure reading' : `${r[3]} Pa`}`;
const RT = [26, 142], RH = 80;
const ROVER_PANELS = [{ name: 'Air temperature', unit: '°C, daily low and high', lo: -100, hi: 20, ticks: [-100, -60, -20, 20], cols: [1, 2] }, { name: 'Air pressure', unit: 'Pa', lo: 650, hi: 950, ticks: [700, 800, 900], cols: [3] }] as const;
const roverAxis = () => timeAxis(Date.UTC(2012, 6, 1), Math.max(Date.UTC(2026, 11, 31), rover?.at(-1)?.[0] ?? 0));
export function roverChart(): string {
  const source = `Source: ${link('https://mars.nasa.gov/msl/weather/', 'NASA Curiosity weather')}, by the Centro de Astrobiología in Spain, whose REMS station made the readings. This quick feed is for the public, not for research.`;
  if (!rover?.length) return `<p class="hint">Curiosity’s weather isn’t available right now. Reload to try again. ${source}</p>`;
  const ax = roverAxis(), y = (i: number, v: number) => RT[i] + (1 - (v - ROVER_PANELS[i].lo) / (ROVER_PANELS[i].hi - ROVER_PANELS[i].lo)) * RH, last = rover[rover.length - 1];
  // Averages of 10 days at a time; a gap of 60 days or more breaks the line.
  const lines = (i: number, col: 1 | 2 | 3) => {
    const bins = new Map<number, number[]>();
    for (const r of rover!) { const v = r[col]; if (v != null && v >= ROVER_PANELS[i].lo - 20 && v <= ROVER_PANELS[i].hi + 20) { const k = Math.floor(r[0] / (10 * DAY)); bins.set(k, [...(bins.get(k) ?? []), v]); } }
    const runs: string[][] = []; let before = -99;
    for (const [k, v] of bins) { if (k - before > 6) runs.push([]); before = k; runs[runs.length - 1].push(`${ax.x((k + 0.5) * 10 * DAY).toFixed(1)},${y(i, v.reduce((a, b) => a + b) / v.length).toFixed(1)}`); }
    return runs.map((p) => `<polyline points="${p.join(' ')}" style="stroke-width:1.5"/>`).join('');
  };
  return `<svg viewBox="0 0 ${W} ${RT[1] + RH + 18}" class="chart-svg" role="img" aria-label="Daily low and high air temperature and air pressure at Curiosity since 2012; both repeat every Mars year">
      ${ROVER_PANELS.map((p, i) => `<text x="${LEFT}" y="${RT[i] - 9}" class="t">${p.name} <tspan class="u">${p.unit}</tspan></text>
      ${p.ticks.map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(i, v)}" y2="${y(i, v)}" class="g"/><text x="${LEFT - 4}" y="${y(i, v) + 3}" text-anchor="end">${deg(v)}</text>`).join('')}${p.cols.map((c) => lines(i, c)).join('')}`).join('')}
      ${years(ax, [2014, 2018, 2022, 2026], RT[1] + RH + 14)}<line class="c chart-cross" x1="0" x2="0" y1="${RT[0]}" y2="${RT[1] + RH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readRover(last)}</p>
    <p class="hint">Move over the chart to read a day; lines are 10-day averages. The latest reading is from ${dayText(last[0])}. The pressure has two dips each Mars year, one for each pole’s winter, when part of the air freezes there. It also falls slowly as Curiosity climbs its mountain. ${source}</p>`;
}
const wireRover = (root: ParentNode) => { if (rover?.length) { const ax = roverAxis(); wireAcross(root, (x) => { const r = roverWeather(ax.t(x), Infinity)!; return [ax.x(r[0]), readRover(r)]; }); } };

/** Ingenuity's flights up to a day: the newest one bright, and where the helicopter stood after it. */
export function helicopter(t: number): Drawing {
  const done = FLIGHTS.filter((f) => Date.parse(f[1]) <= t), last = done[done.length - 1];
  if (!last) return {};
  const tip = ([n, day, m, high, speed, s]: (typeof FLIGHTS)[number]) => `<b>Ingenuity’s flight ${n}</b> <span class="dim">${dayText(Date.parse(day))}</span><br>${m ? `${fmtNum(m)} m in ` : 'straight up and down, '}${s} s, up to ${high} m high${speed ? ` and ${speed} m/s` : ''}`;
  return {
    ground: done.map((f) => ({ path: f[6] as LL[], color: f === last ? [255, 255, 255, 255] : [120, 220, 255, 220], width: f === last ? 3 : 2, tip: tip(f) })),
    dots: [{ lon: last[6][last[6].length - 1][0], lat: last[6][last[6].length - 1][1], color: [120, 220, 255, 255], radius: 5, tip: `<b>Ingenuity</b><br>${last[0] === 72 ? 'Its rotor broke as it landed here on 18 Jan 2024. It never flew again.' : `Standing here after flight ${last[0]}, ${dayText(Date.parse(last[1]))}`}` }],
  };
}

const EXTRAS: Extra[] = [
  {
    id: 'photos', label: 'Close-up photos at the rovers', on: true, legend: '', draw: () => ({}),
    note: () => `Zoom in where Perseverance and Curiosity drive, and the blurry base map gives way to photos from orbit, sharp enough to show single boulders (about 25 cm a pixel in the middle). Shown on the Viking color map, in Globe and Flat view. Fly to <button class="link" data-fly="77.40,18.47,12">Perseverance’s route</button> or <button class="link" data-fly="137.40,-4.69,12">Curiosity’s</button>. Pictures by Mars Reconnaissance Orbiter and Mars Express, from ${link('https://science.nasa.gov/mission/mars-2020-perseverance/location-map/', 'NASA’s rover maps')}.`,
  },
  {
    id: 'helicopter', label: 'Ingenuity’s flights', on: true, draw: helicopter, legend: '<span><i style="background:rgb(120,220,255);border-radius:0;height:2px;width:12px"></i>helicopter flight</span>',
    note: (t) => { const n = FLIGHTS.filter((f) => Date.parse(f[1]) <= t).length; return `The first aircraft on another planet flew 72 times beside Perseverance, from April 2021 to January 2024: about 129 minutes and 17 km in all, up to 24 m high, in air about 1% as dense as ours. ${n === 72 ? 'All are drawn' : n ? `${n} had been flown by the selected time` : 'None had been flown yet at the selected time'}, too small to see from far away. <button class="link" data-fly="77.39,18.47,12">Fly there</button> Paths and dates: ${link('https://science.nasa.gov/mission/mars-2020-perseverance/ingenuity-mars-helicopter/', 'NASA/JPL-Caltech')}.`; },
  },
  { id: 'frost', label: 'Season and winter frost', on: true, draw: frost, note: frostNote, legend: '<span><i style="background:rgb(225,245,255);border-radius:0;height:2px;width:12px"></i>edge of the dry-ice frost</span>' },
  {
    id: 'weather', label: 'Weather at Curiosity', on: true, legend: '',
    draw: (t) => { const r = roverWeather(t); return r && (r[1] != null || r[2] != null) ? { labels: [{ lon: GALE[0], lat: GALE[1] - 9, text: `${deg(r[1])} to ${deg(r[2])} °C`, color: [255, 225, 170, 255] }] } : {}; },
    note: (t) => { const r = roverWeather(t), last = rover?.[rover.length - 1]; return `${r ? `${readRover(r)}.` : last ? `No reading near the selected time. The latest is from ${dayText(last[0])}. <button class="link" data-jump="${last[0]}">See that day</button>` : 'Not available right now.'} The low and high of the air at the rover’s mast. All readings are in the chart below.`; },
  },
  {
    id: 'quakes', label: 'Marsquakes', on: true, draw: quakes,
    legend: '<span><i style="background:rgb(255,140,90)"></i>marsquake</span><span><i style="background:rgb(255,240,150)"></i>meteoroid impact it felt</span>',
    note: (t) => `${t < Date.parse(QUAKES[0][1]) ? 'None had been placed yet at the selected time. ' : ''}The ones that could be placed, up to the selected time. InSight listened from 2018 to 2022 and heard over 1,300, but with one seismometer few can be located, and those only to within a few hundred km. Most come from Cerberus Fossae, a set of young cracks. Sources: ${link('https://doi.org/10.1029/2021JE007067', 'Drilleau et al. 2022')} (CC BY 4.0), ${link('https://doi.org/10.1029/2023GL103619', 'Fernando et al. 2023')}, ${link('https://www.uahirise.org/ESP_073077_2155', 'HiRISE')}.`,
  },
  {
    id: 'bubble', label: 'Solar wind boundary', on: false, globe: true, side: true, legend: WIND_LEGEND,
    note: () => `With no planet-wide field, Mars has no real magnetic bubble. The solar wind runs into the upper air itself and is turned aside only about 1,000 km up on the day side; Earth holds it off at some 60,000 km. Unprotected, Mars has lost most of its air to space. Average size and shape from Mars Global Surveyor; it moves in and out with the wind. Source: ${link('https://doi.org/10.1029/1999GL010703', 'Vignes et al. 2000')}.`,
    draw: (_, sun) => (sun ? bubbleDrawing(BUBBLE.edge, BUBBLE.shock, sun, -4) : {}),
  },
];

export const MARS: World = withHeight({
  id: 'mars', name: 'Mars', radiusKm: KM, flat: 3376.2 / 3396.19, plain: 'Base map only', load: loadMars, ready: marsReady, sideZoom: -0.2,
  magnet: { lines: marsLoops, shells: [] },
  linesLegend: `<span><i style="background:rgb(${LOOP_RGB[0][1]})"></i>under 250 km</span><span><i style="background:rgb(${LOOP_RGB[1][1]})"></i>250–600</span><span><i style="background:rgb(${LOOP_RGB[2][1]})"></i>higher</span><span>top of the loop</span>`,
  linesNote: 'Loops of field over patches of magnetized rock, to scale in Globe view. Each strong patch makes its own small shelter from the solar wind, and Mars’s patchy auroras glow around them. Only loops that start over the strongest patches are drawn.',
  measures: MEASURES, extras: [shadowExtra('mars', 'Mars', KM, 3376.2 / 3396.19, 'Rovers have filmed Phobos crossing the sun: it takes about half a minute.'), ...EXTRAS],
  charts: [{ id: 'dust', title: 'Dust and planet-wide storms', html: dustChart, wire: (root) => wireAcross(root, (x) => { const d = dustAt(dAxis.t(x)); return [dAxis.x(solTime(DUST_SOLS[d.i])), d.text]; }) },
    { id: 'rover', title: 'Curiosity’s weather since 2012', html: roverChart, wire: wireRover }, { id: 'descent', title: 'The air on the way down', html: downChart, wire: wireDown }],
  credits: `Maps: ${link('https://astrogeology.usgs.gov', 'USGS Astrogeology')} (NASA/ESA mission mosaics). The base map doesn’t change with time; the weather, frost, moons, sunlight and spacecraft do.`,
} as World, [-8, 14], 'Mars Global Surveyor, 1997–2001', 'Against Mars’s own sea level: the average level of gravity at the equator. The north is a smooth lowland about 5 km below the cratered south, and nobody is sure why. Hellas, in the south, is the deepest basin at 8 km down; Olympus Mons, the tallest volcano known, goes off the scale at 21 km. Averaged over cells about 30 km wide, so peaks come out a little low. Measured with a laser.');
