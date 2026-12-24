// Mercury: ground temperature through its long day, its small magnetic field and bubble, gravity, crust, rock makeup, polar ice, hollows and
// volcanic deposits, and the sodium in its thin air. Data is baked by scripts/gen-mercury.py. No map drawing here; see main.ts.
// Longitudes are east positive; the maps are fetched when Mercury is opened (loadMercury).
import { bubbleDrawing, BUBBLE_LEGEND } from './bubble';
import type { TrackRow } from './context';
import { fromLonLat, RE_KM, toLonLatAlt, type Vec } from './geomagnetic';
import { link, type Drawing, type Extra, type GiantLine, type LL, type Measure, type RGB, type World } from './giants';
import { withHeight } from './small';
import { splitDateLine } from './magnetosphere';
import { conic, wireAcross } from './mars';
import { BASINS } from './mercury-basins.gen';
import { COLDEST, DAY_CURVES, HOLLOWS, SODIUM, VENTS } from './mercury.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, DAY = 86400_000, KM = 2439.4, YEAR = 87.969, SOLAR_DAY = 2 * YEAR, ECC = 0.20563;
const mod = (x: number, n: number) => ((x % n) + n) % n;
const lon180 = (x: number) => mod(x + 180, 360) - 180;
const whole = (x: number) => String(Math.round(x)).replace('-', '−');

// ---------------------------------------------------------------- where the sun is overhead
/** Degrees gone around the sun since the closest point, for a mean angle in degrees. */
function around(mean: number, ecc = ECC): number {
  const M = mean * RAD; let E = M;
  for (let i = 0; i < 12; i++) E -= (E - ecc * Math.sin(E) - M) / (1 - ecc * Math.cos(E));
  return mean + (E - M) / RAD + (2 * Math.atan2(ecc * Math.sin(E), 1 + Math.sqrt(1 - ecc * ecc) - ecc * Math.cos(E))) / RAD;
}
export interface MercurySky { sun: LL; /** Distance from the sun, AU. */ au: number; /** Degrees around the orbit from the closest point. */ orbit: number; /** Earth days into the two-year cycle that the sunlight repeats in, from a closest pass with the sun over longitude 0. */ day: number }
/** Kepler's ellipse with JPL's approximate elements, and the IAU's spin; within 0.1° of JPL Horizons. */
export function mercurySky(t: number): MercurySky {
  const d = (t + 69184) / DAY + 2440587.5 - 2451545, T = d / 36525, ecc = 0.20563593 + 0.00001906 * T;
  const inc = (7.00497902 - 0.00594749 * T) * RAD, peri = 77.45779628 + 0.16047689 * T, node = (48.33076593 - 0.12534081 * T) * RAD, mean = mod(252.2503235 + 149472.67411175 * T - peri, 360);
  const nu = around(mean, ecc), u = (nu + peri) * RAD - node, au = (0.38709927 * (1 - ecc * ecc)) / (1 + ecc * Math.cos(nu * RAD)), tilt = 23.43928 * RAD;
  const x = Math.cos(node) * Math.cos(u) - Math.sin(node) * Math.sin(u) * Math.cos(inc), y = Math.sin(node) * Math.cos(u) + Math.cos(node) * Math.sin(u) * Math.cos(inc), z = Math.sin(u) * Math.sin(inc);
  const sx = -x, sy = -(y * Math.cos(tilt) - z * Math.sin(tilt)), sz = -(y * Math.sin(tilt) + z * Math.cos(tilt)); // the sun as seen from Mercury, along Earth's equator
  const ra = (281.0103 - 0.0328 * T) * RAD, dec = (61.4155 - 0.0049 * T) * RAD, spin = 329.5988 + 6.1385108 * d;
  const e1 = -Math.sin(ra) * sx + Math.cos(ra) * sy, e2 = -Math.sin(dec) * Math.cos(ra) * sx - Math.sin(dec) * Math.sin(ra) * sy + Math.cos(dec) * sz, up = Math.cos(dec) * Math.cos(ra) * sx + Math.cos(dec) * Math.sin(ra) * sy + Math.sin(dec) * sz;
  const lon = lon180(Math.atan2(e2, e1) / RAD - spin), first = (mean / 360) * YEAR;
  return { sun: [lon, Math.asin(up) / RAD], au, orbit: mod(nu, 360), day: Math.abs(lon180(lon - sunLon(first))) < 90 ? first : first + YEAR };
}
/** Longitude under the sun on a day of the cycle: three turns every two years, slowed and briefly reversed near each closest pass. */
export const sunLon = (day: number) => { const mean = (day / YEAR) * 360; return lon180(around(mean) - 1.5 * mean); };
export const sunTrack = (t: number): TrackRow[] => [-3, -2, -1, 0, 1, 2, 3].map((h) => { const at = t + h * 3600_000, [lon, lat] = mercurySky(at).sun; return [at, lon, lat, 0]; });
export function sunText(t: number): string {
  const { au, sun } = mercurySky(t), later = mercurySky(t + DAY).sun[0], back = lon180(later - sun[0]) > 0;
  return `Mercury is ${au.toFixed(2)} times as far from the sun as Earth is, so sunlight is ${(1 / au ** 2).toFixed(1)} times as strong and the sun looks ${(1 / au).toFixed(1)} times as wide.${back ? ' Near this closest pass it circles the sun faster than it spins, so the sun is moving backward across its sky.' : ''}`;
}

// ---------------------------------------------------------------- the maps fetched when Mercury is opened
export interface MercuryMaps { maps: Uint8Array; heat: Uint8Array }
let data: MercuryMaps | null = null;
const CELLS = 360 * 180, ICE = 5 * CELLS, SIZES = { maps: ICE + 720 * 160, heat: 88 * 46 * 180 };
export const setMercuryMaps = (m: MercuryMaps | null) => { data = m; };
let asked: Promise<void> | null = null;
export const loadMercury = (): Promise<void> => (asked ??= Promise.all((['maps', 'heat'] as const).map(async (n) => {
  const r = await fetch(`/mercury/${n}.bin`), b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (b?.length !== SIZES[n]) throw new Error(`/mercury/${n}.bin: HTTP ${r.status}`); // a missing file can come back as the app's own page
  return b;
})).then(([maps, heat]) => setMercuryMaps({ maps, heat })).catch((e) => { asked = null; throw e; }));
export const mercuryReady = () => !!data;
const cell = (n: number, x: number) => Math.min(n - 1, Math.max(0, Math.floor(x)));
const fixed = (k: number, lon: number, lat: number, scale: (v: number) => number) => { const v = data ? data.maps[k * CELLS + cell(180, 90 - lat) * 360 + cell(360, mod(lon + 180, 360))] : 0; return v ? scale(v - 1) : null; };
/** Stronger or weaker than the average, mGal (0.01 mm/s²). */
export const gravity = (lon: number, lat: number) => fixed(0, lon, lat, (v) => v * 2.4 - 300);
export const crust = (lon: number, lat: number) => fixed(1, lon, lat, (v) => v / 4);
/** By weight, as a share of the silicon. */
export const magnesium = (lon: number, lat: number) => fixed(2, lon, lat, (v) => v / 300);
export const aluminum = (lon: number, lat: number) => fixed(3, lon, lat, (v) => v / 700);
export const sulfur = (lon: number, lat: number) => fixed(4, lon, lat, (v) => v / 1200);
/** Percent of the ground whose average stays below 110 K (−163 °C); only worked out within 15° of the poles. */
export function iceShare(lon: number, lat: number): number | null {
  if (!data || Math.abs(lat) < 75) return null;
  const v = data.maps[ICE + (lat > 0 ? cell(80, (90 - lat) * 4) : 80 + cell(80, (-70 - lat) * 4)) * 720 + cell(720, mod(lon + 180, 360) * 2)];
  return v ? (v - 1) / 2 : null;
}
/** Temperature of smooth ground, °C, on a day (0 to 176) of the cycle. */
export function groundTemp(lon: number, lat: number, day: number): number | null {
  if (!data) return null;
  const h = data.heat, y = Math.abs(lat) / 2, x = mod(lon, 360) / 2, d = mod(day, SOLAR_DAY), i = Math.min(44, Math.floor(y)), j = Math.floor(x), k = Math.floor(d), wy = y - i, wx = x - j, wd = d - k;
  const one = (n: number, r: number, c: number) => { n %= 176; return h[(n % 88) * 8280 + r * 180 + ((c + (n >= 88 ? 90 : 0)) % 180)]; };
  const flat = (n: number) => (one(n, i, j) * (1 - wx) + one(n, i, j + 1) * wx) * (1 - wy) + (one(n, i + 1, j) * (1 - wx) + one(n, i + 1, j + 1) * wx) * wy;
  return (flat(k) * (1 - wd) + flat(k + 1) * wd) * 2.9 - 273.15;
}

// ---------------------------------------------------------------- magnetic field: a bar magnet lined up with the spin, moved north
const POWER = 190, NORTH = 479 / 2440;
/** At the ground, nT. */
export function magnetic(_: number, lat: number): number {
  const z = Math.sin(lat * RAD) - NORTH, r = Math.hypot(Math.cos(lat * RAD), z);
  return (POWER * Math.sqrt(1 + 3 * (z / r) ** 2)) / r ** 3;
}
const SHELLS: [number, RGB][] = [[1.2, [255, 214, 102]], [1.35, [255, 150, 90]], [1.5, [225, 95, 160]]];
let lineCache: GiantLine[] | null = null;
export const fieldLines = (): GiantLine[] => (lineCache ??= SHELLS.flatMap(([L, color]) => Array.from({ length: 12 }, (_, i): GiantLine => {
  const lon = i * 30 - 180, path: Vec[] = [];
  for (let a = 1; a < 180; a++) {
    const r = L * Math.sin(a * RAD) ** 2, x = r * Math.sin(a * RAD), z = r * Math.cos(a * RAD) + NORTH, far = Math.hypot(x, z);
    if (far >= 1) path.push([lon, Math.atan2(z, x) / RAD, (far - 1) * RE_KM * 1000]);
  }
  return { path, ground: splitDateLine(path.map((p): LL => [p[0], p[1]])), color, shell: L };
})));
/** Winslow et al. 2013, from MESSENGER's crossings; smaller when the sun is close and the wind strong (as the sixth root of its push). */
export const bubbleSize = (au: number) => (au / 0.39) ** (1 / 3);
const SHOCK = conic(0.5, 1.02, 1.46 * 2.02);
export function bubble(sun: LL, au: number): Drawing {
  const k = bubbleSize(au), d = bubbleDrawing((a) => 1.45 * k * Math.sqrt(2 / (1 + Math.cos(a))), (a) => SHOCK(a) * k, sun, -5);
  return { space: d.space!.map((l) => ({ ...l, path: l.path.map((p) => { const v = fromLonLat(p[0], p[1], 1 + p[2] / (RE_KM * 1000)); return toLonLatAlt([v[0], v[1], v[2] + NORTH]); }) })) }; // centered on the magnet
}

// ---------------------------------------------------------------- maps to color
const PDS = 'https://pds-geosciences.wustl.edu/messenger/', XRS = `${link(`${PDS}mess-h-xrs-3-rdr-maps-v1/`, 'MESSENGER X-ray spectrometer')}, 2011–2015`, POLAR = link('https://zenodo.org/records/24408420', 'a 2026 study, Zenodo');
const rock = (id: string, name: string, value: Measure['value'], top: number, digits: number, ramp: RGB[], note: string): Measure => ({ id, label: `${name} in the rock`, short: name, unit: 'per part of silicon', when: '2011–2015', domain: [0, top], digits, ramp, value, grid: [360, 180], smooth: false, note: `${note} Shown by weight against silicon. The details are finer in the north, where MESSENGER flew low. Source: ${XRS}.` });
const MEASURES: Measure[] = [
  {
    id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'at the selected time, worked out', domain: [-180, 430], digits: 0,
    ramp: [[16, 12, 44], [58, 36, 110], [140, 50, 110], [225, 100, 70], [255, 200, 100], [255, 250, 220]],
    frame: (t) => Math.round(mercurySky(t).day * 2), value: (lon, lat, frame = 0) => groundTemp(lon, lat, frame / 2), grid: [360, 180], smooth: true,
    note: `The widest swing of any planet: ${whole(Math.max(...DAY_CURVES.hot))} °C at noon at the hottest places, ${whole(Math.min(...DAY_CURVES.hot))} °C before dawn. No spacecraft has mapped it yet, so this is our own model of smooth ground: sunlight on the real orbit, and soil like the Moon’s (${link('https://doi.org/10.1002/2017JE005387', 'Hayne et al. 2017')}). Run for the Moon, it comes within 7 °C of what was measured there at noon and at night. Hills, craters and rocks are left out. BepiColombo should measure it from 2027.`,
  },
  {
    id: 'ice', label: 'Where ice could last', short: 'Could keep ice', unit: '% of ground', when: 'worked out from temperature, near the poles', domain: [0, 100], digits: 0,
    ramp: [[24, 28, 44], [30, 80, 130], [70, 160, 210], [180, 230, 245], [255, 255, 255]], value: iceShare, grid: [720, 720], smooth: false,
    note: `Share of the ground whose average stays below −163 °C, cold enough for ice under a little soil to last. Some crater floors never see the sun: the coldest never gets above ${whole(COLDEST)} °C. Here ice is more than a guess: radar from Earth sees bright patches in these craters, and MESSENGER found hydrogen around the north pole that fits water ice. The south is less certain. Only worked out within 15° of the poles; Atlas or Globe view shows them best. Source: ${POLAR} (CC BY 4.0), not yet reviewed by other scientists.`,
  },
  {
    id: 'magnetic', label: 'Magnetic field', short: 'Magnetic field', unit: 'nT', when: 'at the ground, average model', domain: [200, 750], digits: 0,
    ramp: [[18, 18, 34], [50, 50, 120], [60, 130, 170], [150, 210, 140], [255, 240, 150]], value: magnetic, grid: [360, 180], smooth: true,
    note: `Mercury is the only other rocky planet with a field of its own from a molten core, about 1% as strong as Earth’s (25,000 to 65,000 nT). It is centered 479 km north of the middle, so the north pole has over three times the field of the south. This is that simple magnet, without the weak patches of magnetized rock or the solar wind’s effect. Source: ${link('https://doi.org/10.1029/2012JE004159', 'Anderson et al. 2012')}, from MESSENGER.`,
  },
  {
    id: 'gravity', label: 'Gravity', short: 'Gravity, against average', unit: 'mGal', when: 'MESSENGER, 2011–2015', domain: [-200, 200], digits: 0,
    ramp: [[40, 70, 160], [110, 160, 210], [225, 225, 225], [235, 150, 100], [170, 40, 40]], value: gravity, grid: [360, 180], smooth: true,
    note: `Red spots such as Caloris are dense rock under old impact basins and lava plains. 200 mGal is about 0.05% of Mercury’s gravity. The south is blurred, because MESSENGER passed high over it. Source: ${link(`${PDS}mess-h-rss_mla-5-sdp-v1/`, 'NASA MESSENGER radio science')}.`,
  },
  { id: 'crust', label: 'Crust thickness', short: 'Crust', unit: 'km', when: 'from gravity and height', domain: [10, 60], digits: 0, ramp: [[20, 40, 40], [30, 90, 85], [90, 150, 100], [190, 200, 110], [255, 245, 200]], value: crust, grid: [360, 180], smooth: true, note: `How deep the crust goes before the mantle, which is itself thin: the iron core fills about 85% of the way out. One of several models that fit; it is set to average 35 km. Source: ${link('https://zenodo.org/records/13938934', 'Broquet et al. 2024, Zenodo')} (CC BY 4.0).` },
  rock('magnesium', 'Magnesium', magnesium, 0.8, 1, [[30, 30, 50], [60, 70, 130], [70, 140, 140], [170, 200, 120], [255, 245, 170]], 'A large area in the western half is rich in it, perhaps from deeper, hotter melting; the northern lava plains and Caloris have less.'),
  rock('aluminum', 'Aluminum', aluminum, 0.36, 2, [[30, 30, 50], [90, 60, 90], [170, 80, 80], [230, 140, 70], [255, 230, 150]], 'Highest in the lava plains inside Caloris, and lowest where magnesium is high.'),
  rock('sulfur', 'Sulfur', sulfur, 0.15, 3, [[24, 22, 40], [70, 40, 110], [150, 50, 130], [230, 100, 100], [255, 220, 140]], 'Mercury’s rock holds far more sulfur than Earth’s, a surprise so near the sun. It can only be read during strong solar flares, so much of the north is blank.'),
];

// ---------------------------------------------------------------- places
const HOT: RGBA4 = [255, 170, 90, 255], MILD: RGBA4 = [150, 200, 255, 255], VENT: RGBA4 = [255, 120, 90, 230], HOLLOW: RGBA4 = [130, 240, 230, 200];
export const heatPoles = (): Drawing => ({ dots: [0, 180, 90, -90].map((lon, i) => ({ lon, lat: 0, color: i < 2 ? HOT : MILD, radius: 5, tip: i < 2 ? '<b>Hot longitude</b><br>Every other closest pass, the sun stands still overhead here.' : '<b>Mild longitude</b><br>Noon here always comes when Mercury is farthest from the sun.' })), labels: [0, 180, 90, -90].map((lon, i) => ({ lon, lat: 0, text: i < 2 ? 'Hot longitude' : 'Mild longitude', color: i < 2 ? HOT : MILD })) });
export const vents = (): Drawing => ({
  ground: VENTS.flatMap(([, , km2, ring]) => splitDateLine(ring).map((path) => ({ path, color: VENT, width: 2, tip: `Bright volcanic ash, about ${(+km2.toPrecision(2)).toLocaleString('en-US')} km²` }))),
  dots: VENTS.map(([lat, lon, km2]) => ({ lon, lat, color: VENT, radius: 3.5, tip: `<b>Explosive volcano</b><br>Bright ash over about ${(+km2.toPrecision(2)).toLocaleString('en-US')} km²` })),
});
const holes = HOLLOWS.reduce((s, h) => s + h[2], 0);
export const hollows = (): Drawing => ({ dots: HOLLOWS.map(([lat, lon, n]) => ({ lon, lat, color: HOLLOW, radius: 2 + Math.sqrt(n) * 0.6, tip: `<b>Hollows</b><br>${n === 1 ? 'One group of pits' : `${n} groups of pits`} within about 40 km` })) });

const BASIN: RGBA4 = [240, 205, 130, 235], FAINT: RGBA4 = [200, 185, 160, 120];
/** Points on the ground `km` from a place, all the way around. */
export function circleAround(lat: number, lon: number, km: number, n = 90): LL[] {
  const d = km / KM, la = lat * RAD;
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * 2 * Math.PI, y = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(a));
    return [lon180(lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(y)) / RAD), y / RAD];
  });
}
export const basins = (): Drawing => ({
  ground: BASINS.flatMap(([lat, lon, km, name, sure]) => splitDateLine(circleAround(lat, lon, km / 2)).map((path) => ({
    path, color: sure ? BASIN : FAINT, width: sure ? 2 : 1.5, tip: `<b>${name || 'Unnamed'} basin</b><br>${km.toLocaleString('en-US')} km across${sure ? '' : '<br>probable: its rim is hard to make out'}`,
  }))),
});

const EXTRAS: Extra[] = [
  { id: 'basins', label: 'Giant impact basins', on: false, draw: basins, legend: '<span><i style="background:rgb(240,205,130)"></i>certain</span><span><i style="background:rgb(200,185,160)"></i>probable</span>', note: () => `${BASINS.length} scars more than 300 km across, from the first billion years. Many are buried by lava or worn down by later hits, and were found from height and gravity. The circles are drawn from each one’s center and size; the largest certain one is Caloris, about ${BASINS.find((b) => b[3] === 'Caloris')![2].toLocaleString('en-US')} km. Sources: ${link('https://doi.org/10.1029/2019JE006212', 'Orgel et al. 2020')}, from ${link('https://zenodo.org/records/24121845', 'Phillips 2026, Zenodo')} (CC BY 4.0).` },
  { id: 'poles', label: 'Hot and mild longitudes', on: true, draw: heatPoles, legend: '<span><i style="background:rgb(255,170,90)"></i>hottest at noon</span><span><i style="background:rgb(150,200,255)"></i>mildest at noon</span>', note: (t) => `Mercury spins exactly three times every two trips around the sun, so the same two longitudes, 0° and 180°, take turns facing it at each closest pass. ${sunText(t)}` },
  { id: 'vents', label: 'Explosive volcanoes', on: true, draw: vents, legend: '<span><i style="background:rgb(255,120,90)"></i>bright volcanic ash</span>', note: () => `${VENTS.length} patches of bright ash thrown out by gas-rich eruptions, probably billions of years ago. The largest is northeast of Rachmaninoff. Many more vents are known; these are the ones one study outlined. Source: ${link('https://zenodo.org/records/8200052', 'Zenodo')} (CC BY 4.0).` },
  { id: 'hollows', label: 'Hollows', on: false, draw: hollows, legend: '<span><i style="background:rgb(130,240,230)"></i>hollows; larger: more of them</span>', note: () => `Shallow, bright pits found on no other world, young enough that they may still be growing. Something in the rock seems to turn to gas in the heat. ${holes.toLocaleString('en-US')} were found by computer in MESSENGER’s pictures, gathered here by square degree. Sources: ${link('https://doi.org/10.1029/2024JH000431', 'Bickel et al. 2025')}, corrected in ${link('https://zenodo.org/records/24121845', 'Phillips 2026, Zenodo')} (CC BY 4.0).` },
  { id: 'bubble', label: 'Magnetic bubble', on: false, globe: true, side: true, legend: BUBBLE_LEGEND, draw: (t, sun) => (sun ? bubble(sun, mercurySky(t).au) : {}), note: (t) => `The field holds the solar wind off by only about ${(Math.round((1.45 * bubbleSize(mercurySky(t).au) - 1) * KM / 100) * 100).toLocaleString('en-US')} km above the ground at this distance from the sun; Earth’s holds it off at some 60,000 km. Strong solar storms can push it right down to the ground. Average shape from MESSENGER’s crossings, sized for the distance from the sun; not measured at this moment. Source: ${link('https://doi.org/10.1002/jgra.50237', 'Winslow et al. 2013')}.` },
];

// ---------------------------------------------------------------- charts
const W = 288, LEFT = 38, RIGHT = 8, TOP = 26, CH = 130;
const PLACES: [string, string, number][] = [['hot', 'Equator, hot longitudes', 0], ['mid', 'Equator, halfway between', 44], ['warm', 'Equator, mild longitudes', 90], ['sixty', '60° north, hot longitudes', 0], ['polar', '84° north, hot longitudes', 0]];
/** Day of the cycle when the sun is highest at a longitude. */
const noonDay = (lon: number) => { let best = 0; for (let d = 0; d < 176; d++) if (Math.abs(lon180(sunLon(d) - lon)) < Math.abs(lon180(sunLon(best) - lon))) best = d; return best; };
const CENTERED = Object.fromEntries(PLACES.map(([k, , lon]) => { const n = lon ? noonDay(lon) : 0; return [k, Array.from({ length: 177 }, (_, i) => DAY_CURVES[k][mod(n + i - 88, 176)])]; }));
const cx = (i: number) => LEFT + (i / 176) * (W - LEFT - RIGHT), cy = (v: number) => TOP + (1 - (v + 200) / 650) * CH;
export const readDay = (k: string, i: number) => `<b>${i === 88 ? 'Noon' : `${Math.abs(i - 88)} Earth ${Math.abs(i - 88) === 1 ? 'day' : 'days'} ${i < 88 ? 'before' : 'after'} noon`}</b>: ${whole(CENTERED[k][i])} °C`;
export function dayChart(): string {
  const line = (k: string) => `<polyline data-line="${k}" class="${k === 'hot' ? '' : 'other'}" points="${CENTERED[k].map((v, i) => `${cx(i).toFixed(1)},${cy(v).toFixed(1)}`).join(' ')}"/>`;
  return `<label class="pl">Where <select class="day-pick" aria-label="Place">${PLACES.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
    <svg viewBox="0 0 ${W} ${TOP + CH + 18}" class="chart-svg" role="img" aria-label="Modeled ground temperature through one Mercury day at five places">
      <text x="${LEFT}" y="11" class="t">Ground temperature <tspan class="u">°C, through one Mercury day</tspan></text>
      ${[-200, 0, 200, 400].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${cy(v)}" y2="${cy(v)}" class="${v ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${cy(v) + 3}" text-anchor="end">${whole(v)}</text>`).join('')}
      ${[0, 44, 88, 132, 176].map((i) => `<text x="${cx(i)}" y="${TOP + CH + 13}" text-anchor="${i === 176 ? 'end' : 'middle'}">${['midnight', 'sunrise', 'noon', 'sunset', ''][i / 44]}</text>`).join('')}
      ${[...PLACES].reverse().map(([k]) => line(k)).join('')}<line class="c chart-cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + CH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readDay('hot', 88)}</p>
    <p class="hint">One Mercury day, noon to noon, lasts 176 Earth days: two of its years. At the hot longitudes the sun stops and backs up a little around noon. At the mild ones it does that at sunrise and sunset, so it rises twice. Our model, as on the map; the other places are gray.</p>`;
}
function wireDay(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), pick = root.querySelector<HTMLSelectElement>('.day-pick'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !pick || !out || !line) return;
  pick.addEventListener('change', () => {
    svg.querySelectorAll('polyline').forEach((p) => p.setAttribute('class', p.dataset.line === pick.value ? '' : 'other'));
    const p = svg.querySelector(`polyline[data-line="${pick.value}"]`)!;
    p.parentNode!.insertBefore(p, line); // on top
    out.innerHTML = readDay(pick.value, 88);
    line.setAttribute('visibility', 'hidden');
  });
  wireAcross(root, (x) => { const i = Math.max(0, Math.min(176, Math.round(((x - LEFT) / (W - LEFT - RIGHT)) * 176))); return [cx(i), readDay(pick.value, i)]; });
}
const HOURS: [string, string, string][] = [['06', 'Sunrise', 'rgb(110,180,255)'], ['12', 'Noon', 'rgb(255,190,90)'], ['18', 'Sunset', 'rgb(240,110,150)']], AH = 110;
const ax = (bin: number) => LEFT + ((bin + 0.5) / 24) * (W - LEFT - RIGHT), ay = (v: number) => TOP + 12 + (1 - v / 100) * AH;
export const readSodium = (b: number) => `<b>${b * 15}° to ${b * 15 + 15}° around the orbit</b>: ${HOURS.map(([k, n]) => `${n.toLowerCase()} ${SODIUM[k][b] == null ? 'not measured' : `${SODIUM[k][b]}%`}`).join(', ')}`;
export function sodiumChart(): string {
  const marks = (k: string, color: string) => SODIUM[k].map((v, b) => (v == null ? '' : `${SODIUM[k][b + 1] == null ? '' : `<line x1="${ax(b).toFixed(1)}" y1="${ay(v).toFixed(1)}" x2="${ax(b + 1).toFixed(1)}" y2="${ay(SODIUM[k][b + 1]!).toFixed(1)}" style="stroke:${color};stroke-width:1.6"/>`}<circle cx="${ax(b).toFixed(1)}" cy="${ay(v).toFixed(1)}" r="2.2" style="fill:${color}"/>`)).join('');
  return `<svg viewBox="0 0 ${W} ${TOP + AH + 30}" class="chart-svg" role="img" aria-label="Sodium above Mercury at sunrise, noon and sunset through its year">
      <text x="${LEFT}" y="11" class="t">Sodium in the air <tspan class="u">% of the most, through Mercury’s year</tspan></text>
      ${HOURS.map(([, n, c], i) => `<circle cx="${LEFT + 4 + i * 62}" cy="21" r="3" style="fill:${c}"/><text x="${LEFT + 11 + i * 62}" y="24">${n}</text>`).join('')}
      ${[0, 50, 100].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${ay(v)}" y2="${ay(v)}" class="${v ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${ay(v) + 3}" text-anchor="end">${v}</text>`).join('')}
      ${([[0, 'closest', 'start'], [12, 'farthest from the sun', 'middle'], [24, 'closest', 'end']] as const).map(([b, n, a]) => `<text x="${ax(b - 0.5)}" y="${TOP + 12 + AH + 14}" text-anchor="${a}">${n}</text>`).join('')}
      ${HOURS.map(([k, , c]) => marks(k, c)).join('')}<line class="c chart-cross" x1="0" x2="0" y1="${TOP + 12}" y2="${TOP + 12 + AH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readSodium(9)}</p>
    <p class="hint">Mercury has no real air, only atoms knocked off the ground by sunlight, solar wind and tiny meteoroids. Sodium glows brightest. Sunlight pushes it away into a tail like a comet’s. Middle values of MESSENGER’s readings; gaps were not measured. Source: ${link('https://doi.org/10.1029/2020JE006472', 'Suzuki et al. 2020')}, ${link('https://zenodo.org/records/3975875', 'Zenodo')} (CC BY 4.0).</p>`;
}

export const MERCURY: World = withHeight({
  id: 'mercury', name: 'Mercury', radiusKm: KM, flat: 1, plain: 'Base map only', load: loadMercury, ready: mercuryReady, sideZoom: 0, sunTrack,
  magnet: { lines: fieldLines, shells: SHELLS },
  linesNote: 'Mercury’s own field, a small copy of Earth’s, moved toward the north pole. Lines that would reach farther are swept away by the solar wind on the day side, or stretched into a tail on the night side; those aren’t drawn.',
  measures: MEASURES, extras: EXTRAS,
  charts: [{ id: 'day', title: 'Temperature through a Mercury day', html: dayChart, wire: wireDay }, { id: 'sodium', title: 'Sodium in the thin air', html: sodiumChart, wire: (root) => wireAcross(root, (x) => { const b = Math.max(0, Math.min(23, Math.floor(((x - LEFT) / (W - LEFT - RIGHT)) * 24))); return [ax(b), readSodium(b)]; }) }],
  credits: `Base maps: ${link('https://astrogeology.usgs.gov', 'USGS Astrogeology')} (NASA MESSENGER and Mariner 10). They don’t change with time; the temperature, sunlight and spacecraft do.`,
} as World, [-4, 4], 'MESSENGER, 2011–2015', 'Against a ball 2,439.4 km in radius. The lowest ground is in Rachmaninoff crater, over 5 km down, and the lava plains of the far north are low too. Averaged over cells about 20 km wide, so peaks come out a little low. From overlapping pictures, tied to the laser’s heights.');
