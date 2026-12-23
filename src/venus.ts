// Venus: Akatsuki's cloud pictures by date, cloud winds, the air at the ground, crust, volcanoes, probes and balloons, and where the
// solar wind is turned aside. Data is baked by scripts/gen-venus.py. No map drawing here; see main.ts.
// Longitudes are east positive; the ground maps are fetched when Venus is opened (loadVenus), cloud pictures one at a time.
import { bubbleDrawing } from './bubble';
import type { TrackRow } from './context';
import { link, type Drawing, type Extra, type LL, type Measure, type World } from './giants';
import { splitDateLine } from './magnetosphere';
import { conic, timeAxis, wireAcross, WIND_LEGEND, years } from './mars';
import { AIR, BALLOONS, IR_TIMES, PROBES, PROBE_WINDS, UV_TIMES, VOLCANO_COUNT, VOLCANOES, WIND_YEARS } from './venus.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, HOUR = 3600_000, DAY = 86400_000;
const mod = (x: number, n: number) => ((x % n) + n) % n;
const lon180 = (x: number) => mod(x + 180, 360) - 180;
const dayText = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const whole = (x: number) => String(Math.round(x)).replace('-', '−');

// ---------------------------------------------------------------- where the sun is overhead
/** Longitude and latitude beneath the sun: Venus's orbit (Standish's elements for 1800 to 2050) and spin (IAU 2009). Within 0.05° of JPL Horizons. */
export function venusSun(t: number): LL {
  const d = (t + 69184) / DAY + 2440587.5 - 2451545, T = d / 36525;
  const a = 0.72333566, e = 0.00677672 - 0.00004107 * T, tilt = (3.39467605 - 0.0007889 * T) * RAD, w = 131.60246718 + 0.00268329 * T, node = (76.67984255 - 0.27769418 * T) * RAD;
  const M = mod(181.9790995 + 58517.81538729 * T - w, 360) * RAD, o = w * RAD - node;
  let E = M;
  for (let i = 0; i < 8; i++) E = M + e * Math.sin(E);
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E), u = x * Math.cos(o) - y * Math.sin(o), v = x * Math.sin(o) + y * Math.cos(o);
  const X = u * Math.cos(node) - v * Math.sin(node) * Math.cos(tilt), Y = u * Math.sin(node) + v * Math.cos(node) * Math.cos(tilt), Z = v * Math.sin(tilt), r = Math.hypot(X, Y, Z), eps = 23.43928 * RAD;
  const sun = [-X / r, -(Y * Math.cos(eps) - Z * Math.sin(eps)) / r, -(Y * Math.sin(eps) + Z * Math.cos(eps)) / r];
  const ra = 272.76 * RAD, dec = 67.16 * RAD, spin = 160.2 - 1.4813688 * d; // the spin is backward: the sun rises in the west
  const along = -sun[0] * Math.sin(ra) + sun[1] * Math.cos(ra), up = sun[0] * Math.cos(dec) * Math.cos(ra) + sun[1] * Math.cos(dec) * Math.sin(ra) + sun[2] * Math.sin(dec);
  const side = -sun[0] * Math.sin(dec) * Math.cos(ra) - sun[1] * Math.sin(dec) * Math.sin(ra) + sun[2] * Math.cos(dec);
  return [lon180(Math.atan2(side, along) / RAD - spin), Math.asin(up) / RAD];
}
export const sunTrack = (t: number): TrackRow[] => [-3, -2, -1, 0, 1, 2, 3].map((h) => { const at = t + h * HOUR, [lon, lat] = venusSun(at); return [at, lon, lat, 0]; });
/** Hour of the day by the sun, 0 to 24. The sun moves east across Venus, so it is earlier in the day to the east. */
export const localHour = (lon: number, noon: number) => mod(12 - (lon - noon) / 15, 24);

// ---------------------------------------------------------------- the ground maps fetched when Venus is opened
let maps: Uint8Array | null = null;
const CELLS = 180 * 360, SIZE = 3 * CELLS + 36 * 24;
export const setVenusMaps = (m: Uint8Array | null) => { maps = m; };
let asked: Promise<void> | null = null;
export const loadVenus = (): Promise<void> => (asked ??= fetch('/venus/maps.bin').then(async (r) => {
  const b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (b?.length !== SIZE) throw new Error(`/venus/maps.bin: HTTP ${r.status}`); // a missing file can come back as the app's own page
  setVenusMaps(b);
}).catch((e) => { asked = null; throw e; }));
export const venusReady = () => !!maps;
const cell = (n: number, x: number) => Math.min(n - 1, Math.max(0, Math.floor(x)));
const fixed = (k: number, lon: number, lat: number) => (maps ? maps[k * CELLS + cell(180, 90 - lat) * 360 + cell(360, mod(lon + 180, 360))] : null);
/** Height in km above the average, 6,051.8 km from the center. */
export const height = (lon: number, lat: number) => { const v = fixed(0, lon, lat); return v == null ? null : v / 16 - 3; };
export const crust = (lon: number, lat: number) => { const v = fixed(1, lon, lat); return v == null ? null : v / 2.5; };
/** Volcanoes per 100,000 square km, within 250 km. */
export const volcanoes = (lon: number, lat: number) => { const v = fixed(2, lon, lat); return v == null ? null : 400 * (v / 255) ** 2; };
/** Average wind at the cloud tops, m/s to the west, by hour of the day; only seen in daylight. */
export function cloudWind(lon: number, lat: number, noon: number): number | null {
  const v = maps ? maps[3 * CELLS + cell(36, (90 - lat) / 5) * 24 + cell(24, localHour(lon, noon))] : 0;
  return v ? (v - 1) / 2 : null;
}
const poly = (c: number[], x: number) => c.reduce((s, a) => s * x + a, 0);
/** The air at a height (km above the average): °C, bar, and kg/m³ (carbon dioxide with 3.5% nitrogen). */
export function airAt(km: number) {
  const ln = poly(AIR.lnbar, km), kelvin = poly(AIR.kelvin, ln), bar = Math.exp(ln);
  return { celsius: kelvin - 273.15, bar, density: (bar * 1e5) / (191.4 * kelvin) };
}
const ground = (what: 'celsius' | 'bar' | 'density') => (lon: number, lat: number) => { const h = height(lon, lat); return h == null ? null : airAt(h)[what]; };

// ---------------------------------------------------------------- Akatsuki's cloud pictures, by date
export type Kind = 'u' | 'i';
const TIMES: Record<Kind, number[]> = { u: UV_TIMES, i: IR_TIMES }, WIDE: Record<Kind, number> = { u: 720, i: 360 };
const pictures: Partial<Record<Kind, { n: number; gray: Uint8Array }>> = {};
export const setPicture = (k: Kind, n: number, gray: Uint8Array) => { pictures[k] = { n, gray }; };
/** The picture taken closest to a moment. */
export const nearestPicture = (k: Kind, t: number) => TIMES[k].reduce((b, m, i) => (Math.abs(m * 60_000 - t) < Math.abs(TIMES[k][b] * 60_000 - t) ? i : b), 0);
export const pictureTime = (k: Kind, n: number) => TIMES[k][n] * 60_000;
async function loadPicture(k: Kind, n: number) {
  const res = await fetch(`/venus/clouds/${k}_${n}.webp`);
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`Cloud picture ${k}_${n}: HTTP ${res.status}`);
  const image = await createImageBitmap(await res.blob()), w = WIDE[k], c = document.createElement('canvas');
  c.width = w; c.height = w / 2;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(image, 0, 0); image.close();
  setPicture(k, n, g.getImageData(0, 0, w, w / 2).data.filter((_, i) => i % 4 === 0) as unknown as Uint8Array);
}
/** 0 to 1 along the picture's scale, or null where it didn't see. */
function seen(k: Kind, lon: number, lat: number, n: number): number | null {
  const p = pictures[k], w = WIDE[k];
  if (p?.n !== n) return null;
  const v = p.gray[cell(w / 2, ((90 - lat) / 180) * w / 2) * w + cell(w, (mod(lon + 180, 360) / 360) * w)];
  return v < 12 ? null : Math.max(0, (v - 20) / 235);
}
export const cloudBright = (lon: number, lat: number, n: number) => { const v = seen('u', lon, lat, n); return v == null ? null : v * 100; };
export const cloudTemp = (lon: number, lat: number, n: number) => { const v = seen('i', lon, lat, n); return v == null ? null : 205 + v * 50 - 273.15; };
function pictureWhen(k: Kind, t: number) {
  const at = pictureTime(k, nearestPicture(k, t)), days = Math.abs(at - t) / DAY, hour = new Date(at).toISOString().slice(11, 16);
  return `seen ${dayText(at)}, ${hour} UTC${days > 20 ? ` (${days > 700 ? `${Math.round(days / 365.25)} years` : `${Math.round(days)} days`} from the selected time)` : ''}`;
}
/** The day Akatsuki arrived and saw a bow-shaped wave from pole to pole. */
export const WAVE = Date.parse('2015-12-07T20:23Z');

// ---------------------------------------------------------------- maps to color
const AKATSUKI = (doi: string) => `${link(`https://doi.org/10.17597/isas.darts/${doi}`, 'JAXA Akatsuki')} (CC BY 4.0)`;
const VEGA = link('https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/VENUS/vega.html', 'Vega 2 lander'), PV = link('https://atmos.nmsu.edu/PDS/data/PDS4/pv_sed_bundle/', 'Pioneer Venus probes');
const HEIGHTS = link('https://zenodo.org/records/3870926', 'Wieczorek, Zenodo'), HOT: Measure['ramp'] = [[60, 20, 60], [130, 35, 80], [200, 70, 60], [245, 140, 60], [255, 225, 140]];
const AIRNOTE = `Worked out from the height of the ground, so it isn’t measured at each place: probes found nearly the same air at the same height everywhere, day and night. Sources: ${VEGA} and ${PV} (NASA PDS), heights from Magellan (${HEIGHTS}, CC BY 4.0).`;
const MEASURES: Measure[] = [
  {
    id: 'uv', label: 'Clouds in ultraviolet', short: 'Clouds in ultraviolet', unit: '% of brightest', when: 'Akatsuki', domain: [0, 100], digits: 0,
    ramp: [[52, 34, 24], [122, 86, 52], [190, 152, 98], [232, 212, 166], [255, 250, 236]],
    frame: (t) => nearestPicture('u', t), whenAt: (t) => pictureWhen('u', t), picture: { has: (n) => pictures.u?.n === n, load: (n) => loadPicture('u', n) },
    value: (lon, lat, n = 0) => cloudBright(lon, lat, n), grid: [720, 360], smooth: true,
    note: `Dark patches hold something that soaks up ultraviolet; nobody has settled what. The clouds circle Venus in about four days, 60 times faster than the ground turns, so the pattern is new each time. Only the sunlit part that Akatsuki could see is shown; false color. Pictures run ${dayText(UV_TIMES[0] * 60_000)} to ${dayText(UV_TIMES[UV_TIMES.length - 1] * 60_000)}, about 11 days apart at best. We evened out the sunlight and stretched each picture. Source: ${AKATSUKI('vco-00016')}.`,
  },
  {
    id: 'cloudtemp', label: 'Cloud-top temperature', short: 'Cloud tops', unit: '°C', when: 'Akatsuki', domain: [-60, -30], digits: 0,
    ramp: [[24, 26, 84], [44, 92, 164], [92, 172, 184], [226, 212, 142], [240, 122, 72]],
    frame: (t) => nearestPicture('i', t), whenAt: (t) => pictureWhen('i', t), picture: { has: (n) => pictures.i?.n === n, load: (n) => loadPicture('i', n) },
    value: (lon, lat, n = 0) => cloudTemp(lon, lat, n), grid: [360, 180], smooth: true,
    note: `Heat from the cloud tops, 65 to 70 km up, seen by day and night. <button class="link" data-jump="${WAVE}">See the giant wave of 7 December 2015</button>: a bow from pole to pole that stayed still for days over the mountains of Aphrodite, while the clouds raced through it. We allowed for the colder look near the edge of the disk; levels can be off by a few degrees. Sources: ${AKATSUKI('vco-00019')}; the wave: ${link('https://doi.org/10.1038/ngeo2873', 'Fukuhara et al. 2017')}.`,
  },
  {
    id: 'wind', label: 'Wind at the cloud tops', short: 'Wind to the west', unit: 'm/s', when: 'average of 2015–2023, by time of day', domain: [80, 110], digits: 0,
    ramp: [[20, 40, 60], [30, 100, 120], [90, 170, 130], [220, 210, 110], [255, 245, 200]],
    frame: (t) => Math.round(venusSun(t)[0]), value: (lon, lat, noon = 0) => cloudWind(lon, lat, noon), grid: [360, 36], smooth: false,
    note: `From following cloud patterns. Around 100 m/s is 360 km/h, blowing west the whole way around. It is only seen where the sun shines, so the colored part follows the sun. Source: ${AKATSUKI('vco-00020')}, by Horinouchi and others.`,
  },
  { id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'for the height of the ground, any time', domain: [380, 490], digits: 0, ramp: HOT, value: ground('celsius'), grid: [360, 180], smooth: true, note: `Hot enough to melt lead almost everywhere; the high mountains are 80 °C cooler. Day and night differ by only a degree or so. ${AIRNOTE}` },
  { id: 'pressure', label: 'Air pressure at the ground', short: 'Air pressure', unit: 'bar', when: 'for the height of the ground, any time', domain: [45, 105], digits: 0, ramp: [[24, 24, 60], [40, 80, 140], [80, 150, 180], [190, 210, 160], [255, 240, 190]], value: ground('bar'), grid: [360, 180], smooth: true, note: `Earth’s is about 1 bar at sea level. On the plains it is like being 900 m under the sea. ${AIRNOTE}` },
  { id: 'density', label: 'Air density at the ground', short: 'Air density', unit: 'kg/m³', when: 'for the height of the ground, any time', domain: [38, 72], digits: 0, ramp: [[30, 20, 50], [80, 50, 110], [150, 90, 130], [225, 160, 130], [255, 240, 210]], value: ground('density'), grid: [360, 180], smooth: true, note: `Earth’s is about 1.2 at sea level. This is more than 50 times thicker, so even a slow breeze can push sand. ${AIRNOTE}` },
  { id: 'volcanoes', label: 'How many volcanoes', short: 'Volcanoes', unit: 'per 100,000 km²', when: 'from Magellan’s radar pictures, 1990–1994', domain: [0, 120], digits: 0, ramp: [[28, 22, 40], [90, 40, 60], [180, 70, 50], [240, 150, 60], [255, 240, 170]], value: volcanoes, grid: [360, 180], smooth: true, note: `All ${VOLCANO_COUNT.toLocaleString('en-US')} volcanoes in the catalog, counted within 250 km of each place. Almost all are under 5 km wide. Where the radar pictures are poor, some are missed. Source: ${link('https://doi.org/10.7936/77ps-1s85', 'Hahn & Byrne 2022')} (CC BY 4.0).` },
  { id: 'crust', label: 'Crust thickness', short: 'Crust', unit: 'km', when: 'from gravity and height maps', domain: [10, 60], digits: 0, ramp: [[20, 40, 40], [30, 90, 85], [90, 150, 100], [190, 200, 110], [255, 245, 200]], value: crust, grid: [360, 180], smooth: true, note: `How deep the crust goes before the denser mantle. A model: gravity shows where it is thicker or thinner, but not the average, assumed here to be 25 km. Thickest under Ishtar’s mountains. Source: ${link('https://zenodo.org/records/14064036', 'Jiménez-Díaz et al. 2015, Zenodo')} (CC BY 4.0).` },
];

// ---------------------------------------------------------------- volcanoes
const lat = (y: number) => `${Math.abs(y).toFixed(1)}°${y < 0 ? 'S' : 'N'}`;
const BIG: RGBA4 = [255, 170, 100, 170], HOTSPOT: RGBA4 = [255, 80, 60, 255], UNSURE: RGBA4 = [255, 215, 120, 255];
/** [name, latitude, longitude, color, what was seen]. The two lava flows are placed by the paper's own data files; the rest by the feature's center. */
const RECENT: [string, number, number, RGBA4, string][] = [
  ['Maat Mons vent', 0.5, 194.6 - 360, HOTSPOT, '<b>A vent that changed shape</b> <span class="dim">Maat Mons, February to October 1991</span><br>It roughly doubled in size between two Magellan passes, and may have held a lava lake. A collapse without an eruption is possible too. Marked at the volcano’s center.'],
  ['Sif Mons', 21.72, -8.74, UNSURE, '<b>Possible new lava</b> <span class="dim">Sif Mons, 1990 to 1992</span><br>The ground looked different to radar two years later. A 2026 comment argues that only the viewing angle changed.'],
  ['Niobe Planitia', 21.3, 91.51, UNSURE, '<b>Possible new lava</b> <span class="dim">Niobe Planitia, 1990 to 1992</span><br>The ground looked different to radar two years later. A 2026 comment argues that only the viewing angle changed.'],
  ['Idunn Mons', -46.5, 214.5 - 360, UNSURE, '<b>Fresh-looking lava</b> <span class="dim">Idunn Mons</span><br>Venus Express saw flows that glow more than weathered rock should: perhaps younger than 2.5 million years.'],
];
const volcanoDots = (): Drawing => ({ dots: VOLCANOES.map(([y, x, wide, high]) => ({ lon: x, lat: y, color: BIG, radius: 2.5 + wide / 160, tip: `<b>Volcano</b> <span class="dim">${lat(y)}</span><br>${wide.toLocaleString('en-US')} km wide, ${high} km high` })) });
const recent = (): Drawing => ({ dots: RECENT.map(([, y, x, color, tip]) => ({ lon: x, lat: y, color, radius: 7, tip })), labels: RECENT.map(([text, y, x, color]) => ({ lon: x, lat: y - 6, text, color })) });

// ---------------------------------------------------------------- the Vega balloons
const BALLOON: [string, number, RGBA4][] = [['Vega 1 balloon', Date.UTC(1985, 5, 11), [120, 230, 255, 255]], ['Vega 2 balloon', Date.UTC(1985, 5, 15), [170, 255, 170, 255]]];
const balloonTime = (b: number, i: number) => BALLOON[b][1] + BALLOONS[b][i][0]! * 1000;
export function balloons(t: number): Drawing {
  const out: Required<Pick<Drawing, 'ground' | 'dots' | 'labels'>> = { ground: [], dots: [], labels: [] };
  BALLOONS.forEach((rows, b) => {
    const [name, , color] = BALLOON[b], end = rows.length - 1, km = (rows.slice(1).reduce((s, r, i) => s + Math.abs(lon180(r[1]! - rows[i][1]!)) * Math.cos(r[2]! * RAD), 0) * RAD * 6105);
    const path = rows.map((r): LL => [r[1]!, r[2]!]), tip = `<b>${name}</b> <span class="dim">${dayText(balloonTime(b, 0))} to ${dayText(balloonTime(b, end))}</span><br>Drifted ${(Math.round(km / 100) * 100).toLocaleString('en-US')} km at about 54 km up.`;
    for (const p of splitDateLine(path)) out.ground.push({ path: p, color, width: 2.5, tip });
    const flying = t >= balloonTime(b, 0) && t <= balloonTime(b, end), i = flying ? rows.reduce((k, _, j) => (Math.abs(balloonTime(b, j) - t) < Math.abs(balloonTime(b, k) - t) ? j : k), 0) : end, r = rows[i];
    const temp = [...rows.slice(0, i + 1)].reverse().find((x) => x[3] != null)?.[3];
    out.dots.push({ lon: r[1]!, lat: r[2]!, color, radius: 6, tip: flying ? `<b>${name}</b><br>${temp == null ? '' : `${temp} °C, `}moving west at ${whole(r[4]!)} m/s` : `${tip}<br>This is where its last reading came from.` });
    out.labels.push({ lon: r[1]!, lat: r[2]! + (b ? -4 : 4), text: name, color });
  });
  return out;
}

// ---------------------------------------------------------------- where the solar wind is turned aside
/** Shock: focus and shape from Signoles et al. 2023 as given by Garnier et al. 2026, sized to pass 2.14 radii to the side (Zhang et al. 2007). */
const FOCUS = 0.688, E = 1.042, SIDE = 2.14, FAR = Math.hypot(FOCUS, SIDE);
export const BUBBLE = { edge: (a: number) => (a <= Math.PI / 2 ? 1.1 : 1.1 / Math.max(0.05, Math.sin(a))), shock: conic(FOCUS, E, FAR * (1 - (E * FOCUS) / FAR)) };

const EXTRAS: Extra[] = [
  { id: 'recent', label: 'Signs of recent eruptions', on: true, draw: recent, legend: '<span><i style="background:rgb(255,80,60)"></i>vent changed, 1991</span><span><i style="background:rgb(255,215,120)"></i>possible</span>', note: () => `Nobody has seen an eruption happen. These are the best-placed hints that Venus is still active. Sources: ${link('https://doi.org/10.1126/science.abm7735', 'Herrick & Hensley 2023')} (Maat Mons), ${link('https://doi.org/10.1038/s41550-024-02272-1', 'Sulcanese et al. 2024')} (Sif, Niobe), ${link('https://doi.org/10.1038/s41550-026-02832-7', 'the 2026 comment')} on it, and ${link('https://doi.org/10.1126/science.1186785', 'Smrekar et al. 2010')} (Idunn Mons).` },
  { id: 'volcanoes', label: 'Largest volcanoes', on: false, draw: volcanoDots, legend: '<span><i style="background:rgb(255,170,100)"></i>volcano over 100 km wide</span>', note: () => `The ${VOLCANOES.length} that are over 100 km wide. Point at one for its size. For all ${VOLCANO_COUNT.toLocaleString('en-US')}, choose “How many volcanoes” under Measured. Source: ${link('https://doi.org/10.7936/77ps-1s85', 'Hahn & Byrne 2022')} (CC BY 4.0).` },
  { id: 'balloons', label: 'The Vega balloons', on: true, draw: balloons, legend: '<span><i style="background:rgb(120,230,255)"></i>Vega 1 balloon</span><span><i style="background:rgb(170,255,170)"></i>Vega 2 balloon</span>', note: () => `The first balloons on another world. Each rode the wind for about two days in June 1985, in air as thick as on an Earth mountaintop, and radio telescopes followed them. <button class="link" data-jump="${Date.UTC(1985, 5, 12, 2)}">Go to 12 June 1985</button> Source: ${link('https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/VENUS/vega.html', 'NASA PDS')}.` },
  { id: 'bubble', label: 'Solar wind boundary', on: false, globe: true, side: true, legend: WIND_LEGEND, draw: (_, sun) => (sun ? bubbleDrawing(BUBBLE.edge, BUBBLE.shock, sun, -4) : {}), note: () => `Venus has no magnetic field of its own that anyone has detected, perhaps because its core isn’t churning. The solar wind drapes over the upper air instead and is turned aside only some 600 km up on the day side, on average. Sizes are averages; the boundary behind the planet is simplified to a tube. Sources: ${link('https://doi.org/10.1038/nature06026', 'Zhang et al. 2007')} and ${link('https://arxiv.org/abs/2607.27866', 'Garnier et al. 2026')}.` },
];

// ---------------------------------------------------------------- charts
const W = 288, LEFT = 34, RIGHT = 8, TOP = 26, H = 100, wAxis = timeAxis(Date.UTC(2015, 6, 1), Date.UTC(2023, 8, 1)), wy = (v: number) => TOP + (1 - (v - 70) / 40) * H;
const windTime = (r: number[]) => r[0] * DAY;
const windText = (r: number[]) => `<b>Around ${dayText(windTime(r))}</b>: ${whole(r[1])} m/s (${Math.round((r[1] * 3.6) / 10) * 10} km/h), changing by ${whole(r[2])} m/s from day to day`;
export function windChart(): string {
  const xy = (r: number[], v: number) => `${wAxis.x(windTime(r)).toFixed(1)},${wy(v).toFixed(1)}`;
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" role="img" aria-label="Wind at the cloud tops near the equator, 2015 to 2023: between about 80 and 105 meters a second">
      <text x="${LEFT}" y="11" class="t">Wind near the equator <tspan class="u">m/s to the west, around noon</tspan></text>
      ${[70, 80, 90, 100, 110].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${wy(v)}" y2="${wy(v)}" class="g"/><text x="${LEFT - 4}" y="${wy(v) + 3}" text-anchor="end">${v}</text>`).join('')}
      ${WIND_YEARS.map((r) => `<polyline points="${xy(r, r[1] - r[2])} ${xy(r, r[1] + r[2])}" class="other"/><circle cx="${wAxis.x(windTime(r)).toFixed(1)}" cy="${wy(r[1]).toFixed(1)}" r="2.6"/>`).join('')}
      ${years(wAxis, [2016, 2018, 2020, 2022], TOP + H + 14)}<line class="c chart-cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + H}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${windText(WIND_YEARS[0])}</p>
    <p class="hint">Each dot is up to 60 days; the bars show how much the days in it differ. Gaps are when Akatsuki was looking at the night side. The wind speeds up and slows down over years, and why is still being worked out. Source: ${AKATSUKI('vco-00020')}.</p>`;
}
const DOWN: [string, string, string][] = [['vega2', 'Vega 2', '15 Jun 1985, before dawn, 7°S'], ['large', 'Pioneer large probe', '9 Dec 1978, morning, 4°N'], ['day', 'Pioneer day probe', '9 Dec 1978, morning, 31°S'], ['night', 'Pioneer night probe', '9 Dec 1978, night, 29°S'], ['north', 'Pioneer north probe', '9 Dec 1978, night, 59°N']];
const PTOP = 30, PH = 190, GAP = 14, PW = (W - LEFT - GAP * 2 - 6) / 3, TOPKM = 65, py = (km: number) => PTOP + (1 - km / TOPKM) * PH;
const PANELS: { name: string; unit: string; rows: (k: string) => LL[]; pos: (v: number) => number; ticks: [number, string][] }[] = [
  { name: 'Temperature', unit: '°C', rows: (k) => PROBES[k].map((r) => [r[0], r[1] - 273.15]), pos: (v) => (v + 50) / 550, ticks: [[0, '0'], [200, '200'], [400, '400']] },
  { name: 'Pressure', unit: 'bar', rows: (k) => PROBES[k].map((r) => [r[0], r[2]]), pos: (v) => (Math.log10(v) + 1.3) / 3.3, ticks: [[0.1, '0.1'], [1, '1'], [10, '10'], [100, '100']] },
  { name: 'Wind', unit: 'm/s to the west', rows: (k) => (PROBE_WINDS[k] ?? []) as LL[], pos: (v) => (v + 5) / 130, ticks: [[0, '0'], [50, '50'], [100, '100']] },
];
const px = (i: number, v: number) => LEFT + i * (PW + GAP) + PANELS[i].pos(v) * PW;
export function readDown(k: string, km: number): [number, string] {
  const near = <T extends number[]>(rows: T[]) => rows.reduce((b, r) => (Math.abs(r[0] - km) < Math.abs(b[0] - km) ? r : b)), r = near(PROBES[k]), w = PROBE_WINDS[k] && near(PROBE_WINDS[k]);
  return [r[0], `<b>${Math.max(0, r[0]).toFixed(0)} km up</b><br>${whole(r[1] - 273.15)} °C · ${r[2] < 1 ? r[2].toFixed(2) : r[2].toFixed(r[2] < 10 ? 1 : 0)} bar · ${r[3].toFixed(r[3] < 10 ? 1 : 0)} kg/m³${w && Math.abs(w[0] - r[0]) < 2.5 ? ` · wind ${whole(w[1])} m/s` : ''}`];
}
export function downChart(): string {
  const line = (k: string, i: number) => `<polyline data-line="${k}" class="${k === DOWN[0][0] ? '' : 'other'}" points="${PANELS[i].rows(k).map(([km, v]) => `${px(i, v).toFixed(1)},${py(Math.min(TOPKM, Math.max(0, km))).toFixed(1)}`).join(' ')}"/>`;
  return `<label class="pl">Probe <select class="down-pick" aria-label="Probe">${DOWN.map(([k, name]) => `<option value="${k}">${name}</option>`).join('')}</select></label>
    <p class="hint down-when">${DOWN[0][2]}</p>
    <svg viewBox="0 0 ${W} ${PTOP + PH + 18}" class="chart-svg" role="img" aria-label="Temperature, pressure and wind by height, measured by five probes on their way down">
      ${[0, 20, 40, 60].map((k) => `<line x1="${LEFT}" x2="${W - 6}" y1="${py(k)}" y2="${py(k)}" class="${k ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${py(k) + 3}" text-anchor="end">${k}</text>`).join('')}
      ${PANELS.map((p, i) => `<text x="${LEFT + i * (PW + GAP)}" y="11" class="t">${p.name}</text><text x="${LEFT + i * (PW + GAP)}" y="22">${p.unit}</text>
      ${p.ticks.map(([v, l]) => `<line x1="${px(i, v)}" x2="${px(i, v)}" y1="${PTOP}" y2="${PTOP + PH}" class="g"/><text x="${px(i, v)}" y="${PTOP + PH + 12}" text-anchor="middle">${l}</text>`).join('')}
      ${[...DOWN].reverse().map(([k]) => line(k, i)).join('')}`).join('')}<line x1="${LEFT}" x2="${W - 6}" y1="0" y2="0" class="c chart-cross" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readDown('vega2', 0)[1]}</p>
    <p class="hint">Height in km above the landing site. Move over the chart to read the chosen probe; the others are gray. Around 50 km up it is close to Earth-like: about 1 bar and 75 °C, inside clouds of sulfuric acid. Near the ground the wind drops to a slow walk. The Pioneer probes’ thermometers failed at about 13 km, so their temperatures below that are estimates. Vega 2’s wind isn’t in the archive. Sources: NASA PDS (${PV}, ${VEGA}).</p>`;
}
function wireDown(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), pick = root.querySelector<HTMLSelectElement>('.down-pick'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !pick || !out || !line) return;
  pick.addEventListener('change', () => {
    svg.querySelectorAll('polyline').forEach((p) => p.setAttribute('class', p.dataset.line === pick.value ? '' : 'other'));
    svg.querySelectorAll(`polyline[data-line="${pick.value}"]`).forEach((p) => p.parentNode!.insertBefore(p, line)); // on top
    root.querySelector('.down-when')!.textContent = DOWN.find(([k]) => k === pick.value)![2];
    out.innerHTML = readDown(pick.value, 0)[1];
    line.setAttribute('visibility', 'hidden');
  });
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), y = ((e.clientY - box.top) / box.height) * (PTOP + PH + 18), [km, text] = readDown(pick.value, (1 - (y - PTOP) / PH) * TOPKM);
    line.setAttribute('y1', String(py(Math.max(0, km)))); line.setAttribute('y2', String(py(Math.max(0, km)))); line.setAttribute('visibility', 'visible');
    out.innerHTML = text;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

export const VENUS: World = {
  id: 'venus', name: 'Venus', radiusKm: 6051.8, flat: 1, plain: 'Base map only', load: loadVenus, ready: venusReady, sideZoom: 0.2, sunTrack,
  measures: MEASURES, extras: EXTRAS,
  charts: [{ id: 'wind', title: 'Cloud-top wind, 2015–2023', html: windChart, wire: (root) => wireAcross(root, (x) => { const t = wAxis.t(x), r = WIND_YEARS.reduce((b, q) => (Math.abs(windTime(q) - t) < Math.abs(windTime(b) - t) ? q : b)); return [wAxis.x(windTime(r)), windText(r)]; }) },
    { id: 'descent', title: 'The air on the way down', html: downChart, wire: wireDown }],
  credits: `Base maps: ${link('https://astrogeology.usgs.gov', 'USGS Astrogeology')} (NASA Magellan radar, which sees through the clouds). They don’t change with time; the clouds, sunlight and spacecraft do.`,
};
