// The Moon: ground temperature by the hour, magnetic patches, gravity, crust, metals, polar ice, moonquakes, impact flashes, new craters, its
// thin air, the side facing Earth and the wake it leaves in the solar wind. Data is baked by scripts/gen-moon.py. No map drawing here; see main.ts.
// Longitudes are east positive; the maps are fetched when the Moon is opened (loadMoon).
import { add, cross, fromLonLat, toLonLatAlt, unit, type Vec } from './geomagnetic';
import type { TrackRow } from './context';
import { link, type Drawing, type Extra, type LL, type Measure, type World } from './giants';
import { withHeight } from './small';
import { splitDateLine } from './magnetosphere';
import { timeAxis, wireAcross, years } from './mars';
import { AIR, COLDEST, DAY_CURVES, DEEP, FLASHES, NEW_CRATERS, QUAKE_MONTHS, SHALLOW } from './moon.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, HOUR = 3600_000, DAY = 86400_000, KM = 1737.4;
const mod = (x: number, n: number) => ((x % n) + n) % n;
const lon180 = (x: number) => mod(x + 180, 360) - 180;
const dayText = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const whole = (x: number) => String(Math.round(x)).replace('-', '−');

// ---------------------------------------------------------------- where the sun and Earth are overhead
/** Largest terms of the Moon's motion (Meeus, Astronomical Algorithms, ch. 47): multiples of D, M, M′, F, then millionths of a degree. */
const LON = [[0, 0, 1, 0, 6288774], [2, 0, -1, 0, 1274027], [2, 0, 0, 0, 658314], [0, 0, 2, 0, 213618], [0, 1, 0, 0, -185116], [0, 0, 0, 2, -114332], [2, 0, -2, 0, 58793], [2, -1, -1, 0, 57066], [2, 0, 1, 0, 53322], [2, -1, 0, 0, 45758], [0, 1, -1, 0, -40923], [1, 0, 0, 0, -34720], [0, 1, 1, 0, -30383], [2, 0, 0, -2, 15327], [0, 0, 1, 2, -12528], [0, 0, 1, -2, 10980], [4, 0, -1, 0, 10675], [0, 0, 3, 0, 10034], [4, 0, -2, 0, 8548], [2, 1, -1, 0, -7888], [2, 1, 0, 0, -6766], [1, 0, -1, 0, -5163], [1, 1, 0, 0, 4987], [2, -1, 1, 0, 4036]];
const LAT = [[0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200]];
export interface MoonSky { sun: LL; earth: LL; /** Degrees from full Moon, 0 to 180. */ fromFull: number; /** Share of the near side in sunlight. */ lit: number; waxing: boolean; earthKm: number }
/** Within 0.1° of JPL Horizons, 1969 to 2030. */
export function moonSky(t: number): MoonSky {
  const T = ((t + 69184) / DAY + 2440587.5 - 2451545) / 36525;
  const L = 218.3164477 + 481267.88123421 * T, D = 297.8501921 + 445267.1114034 * T, M = 357.5291092 + 35999.0502909 * T, m = 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T, F = 93.272095 + 483202.0175233 * T, node = 125.0445479 - 1934.1362891 * T;
  const sum = (rows: number[][]) => rows.reduce((s, [d, a, b, f, k]) => s + k * Math.sin((d * D + a * M + b * m + f * F) * RAD), 0) / 1e6;
  const lon = L + sum(LON), lat = sum(LAT), earthKm = 385000.56 - 20905.355 * Math.cos(m * RAD) - 3699.111 * Math.cos((2 * D - m) * RAD) - 2955.968 * Math.cos(2 * D * RAD) - 569.925 * Math.cos(2 * m * RAD);
  const sun = 280.46646 + 36000.76983 * T + 1.914602 * Math.sin(M * RAD) + 0.019993 * Math.sin(2 * M * RAD), sunKm = 149597871 * 1.000001018 * (1 - 0.016708634 * Math.cos(M * RAD));
  /** From a direction seen along the ecliptic to a place on the Moon (ch. 53). */
  const place = (l: number, b: number): LL => {
    const I = 1.54242 * RAD, W = (l - node) * RAD, B = b * RAD, A = Math.atan2(Math.sin(W) * Math.cos(B) * Math.cos(I) - Math.sin(B) * Math.sin(I), Math.cos(W) * Math.cos(B));
    return [lon180(A / RAD - F), Math.asin(-Math.sin(W) * Math.cos(B) * Math.sin(I) - Math.sin(B) * Math.cos(I)) / RAD];
  };
  const k = earthKm / sunKm, away = lon180(lon - sun), fromFull = 180 - Math.acos(Math.cos(away * RAD) * Math.cos(lat * RAD)) / RAD;
  return { sun: place(sun + 180 + (k / RAD) * Math.cos(lat * RAD) * Math.sin((sun - lon) * RAD), k * lat), earth: place(lon, lat), fromFull, lit: (1 + Math.cos(fromFull * RAD)) / 2, waxing: away > 0, earthKm };
}
export const sunTrack = (t: number): TrackRow[] => [-3, -2, -1, 0, 1, 2, 3].map((h) => { const at = t + h * HOUR, [lon, lat] = moonSky(at).sun; return [at, lon, lat, 0]; });
/** Hour of the day by the sun, 0 to 24; one lasts 29.5 Earth hours. */
export const localHour = (lon: number, noon: number) => mod(12 + (lon - noon) / 15, 24);

// ---------------------------------------------------------------- the maps fetched when the Moon is opened
export interface MoonMaps { maps: Uint8Array; heat: Uint8Array }
let data: MoonMaps | null = null;
const WIDE = 720 * 360, CELLS = 360 * 180, ICE = WIDE + 5 * CELLS, SIZES = { maps: ICE + 720 * 160, heat: 24 * CELLS };
export const setMoonMaps = (m: MoonMaps | null) => { data = m; };
let asked: Promise<void> | null = null;
export const loadMoon = (): Promise<void> => (asked ??= Promise.all((['maps', 'heat'] as const).map(async (n) => {
  const r = await fetch(`/moon/${n}.bin`), b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (b?.length !== SIZES[n]) throw new Error(`/moon/${n}.bin: HTTP ${r.status}`); // a missing file can come back as the app's own page
  return b;
})).then(([maps, heat]) => setMoonMaps({ maps, heat })).catch((e) => { asked = null; throw e; }));
export const moonReady = () => !!data;
const cell = (n: number, x: number) => Math.min(n - 1, Math.max(0, Math.floor(x)));
const at = (lon: number, lat: number) => cell(180, 90 - lat) * 360 + cell(360, mod(lon + 180, 360));
const fixed = (k: number, lon: number, lat: number, scale: (v: number) => number) => { const v = data ? data.maps[WIDE + k * CELLS + at(lon, lat)] : 0; return v ? scale(v - 1) : null; };
/** Strength at the ground, nT. */
export const magnetic = (lon: number, lat: number) => { const v = data ? data.maps[cell(360, (90 - lat) * 2) * 720 + cell(720, mod(lon + 180, 360) * 2)] : 0; return v ? 400 * ((v - 1) / 254) ** 2 : null; };
/** How much stronger or weaker gravity is than the average, thousandths of a percent of the Moon's own (mGal: 0.01 mm/s²). */
export const gravity = (lon: number, lat: number) => fixed(0, lon, lat, (v) => v * 5 - 500);
export const crust = (lon: number, lat: number) => fixed(1, lon, lat, (v) => v / 3);
export const iron = (lon: number, lat: number) => fixed(2, lon, lat, (v) => v / 8);
export const titanium = (lon: number, lat: number) => fixed(3, lon, lat, (v) => v / 20);
export const thorium = (lon: number, lat: number) => fixed(4, lon, lat, (v) => v / 20);
/** Percent of the ground where ice within a meter of the surface would last; only worked out in a square around each pole, 80° or closer. */
export function iceShare(lon: number, lat: number): number | null {
  if (!data || Math.abs(lat) < 76) return null;
  const v = data.maps[ICE + (lat > 0 ? cell(80, (90 - lat) * 4) : 80 + cell(80, (-70 - lat) * 4)) * 720 + cell(720, mod(lon + 180, 360) * 2)];
  return v ? (v - 1) / 2 : null;
}
/** Ground temperature in °C with the sun overhead at longitude `noon`. */
export function groundTemp(lon: number, lat: number, noon: number): number | null {
  if (!data) return null;
  const h = mod(localHour(lon, noon) - 0.5, 24), i = Math.floor(h), w = h - i, c = at(lon, lat), a = data.heat[i * CELLS + c], b = data.heat[((i + 1) % 24) * CELLS + c];
  if (!a && !b) return null;
  return (!a ? b : !b ? a : a * (1 - w) + b * w) * 1.6 - 273.15;
}

// ---------------------------------------------------------------- maps to color
const PDS = 'https://pds-geosciences.wustl.edu/', LP = `${link(`${PDS}missions/lunarp/`, 'NASA Lunar Prospector')}, 1998–1999`;
const MEASURES: Measure[] = [
  {
    id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'at the selected hour, from years of passes', domain: [-190, 120], digits: 0,
    ramp: [[16, 12, 44], [58, 36, 110], [140, 50, 110], [225, 100, 70], [255, 200, 100], [255, 250, 220]],
    frame: (t) => Math.round(moonSky(t).sun[0]), value: (lon, lat, noon = 0) => groundTemp(lon, lat, noon), grid: [360, 180], smooth: true,
    note: `With no air to hold heat, the ground swings by almost 300 °C between noon and night at the equator. Warm specks at night are young rocky craters, which cool slowly. Averages of 2009–2015 by hour of the day, moved to where the sun is now; the small seasons near the poles and the chill of a lunar eclipse aren’t in it. Source: ${link('https://doi.org/10.1016/j.icarus.2016.08.012', 'NASA LRO Diviner, Williams et al. 2017')}.`,
  },
  {
    id: 'ice', label: 'Where ice could last', short: 'Could keep ice', unit: '% of ground', when: 'worked out from temperature, near the poles', domain: [0, 100], digits: 0,
    ramp: [[24, 28, 44], [30, 80, 130], [70, 160, 210], [180, 230, 245], [255, 255, 255]], value: iceShare, grid: [720, 720], smooth: false,
    note: `Share of the ground cold enough that ice within a meter of the surface would last a billion years. It shows where ice could be, not where it is. Some crater floors never see the sun: the coldest spot averages ${whole(COLDEST)} °C. Only worked out in a square around each pole, to about 80° north and south; Atlas or Globe view shows them best. Source: ${link('https://doi.org/10.1126/science.1187726', 'NASA LRO Diviner, Paige et al. 2010')}.`,
  },
  {
    id: 'magnetic', label: 'Magnetic patches', short: 'Magnetic field', unit: 'nT', when: 'at the ground, worked out from orbit', domain: [0, 100], digits: 0,
    ramp: [[18, 18, 34], [50, 50, 120], [60, 130, 170], [150, 210, 140], [255, 240, 150]], value: magnetic, grid: [720, 360], smooth: true,
    note: `The Moon has no planet-wide field today, only patches of magnetized rock left from when it had one, or from large impacts. Earth’s field is 25,000 to 65,000 nT. Bright swirls such as Reiner Gamma (7°N 59°W) sit on strong patches. Source: ${link('https://zenodo.org/records/3873648', 'Wieczorek, Zenodo')} (CC BY 4.0), after ${link('https://doi.org/10.1002/2014JE004785', 'Tsunakawa et al. 2015')} from Lunar Prospector and Kaguya.`,
  },
  {
    id: 'gravity', label: 'Gravity', short: 'Gravity, against average', unit: 'mGal', when: 'GRAIL, 2012', domain: [-400, 400], digits: 0,
    ramp: [[40, 70, 160], [110, 160, 210], [225, 225, 225], [235, 150, 100], [170, 40, 40]], value: gravity, grid: [360, 180], smooth: true,
    note: `The red bullseyes are “mascons”: dense rock under the large seas such as Imbrium and Serenitatis, strong enough to pull low orbits off course. 400 mGal is about 0.25% of the Moon’s gravity. Source: ${link(`${PDS}missions/grail/`, 'NASA GRAIL')}.`,
  },
  { id: 'crust', label: 'Crust thickness', short: 'Crust', unit: 'km', when: 'from gravity and moonquakes', domain: [0, 70], digits: 0, ramp: [[20, 40, 40], [30, 90, 85], [90, 150, 100], [190, 200, 110], [255, 245, 200]], value: crust, grid: [360, 180], smooth: true, note: `How deep the crust goes before the denser mantle: thinner on the side facing Earth, almost gone under the largest impact basins. One of several models that fit, with an average near 38 km. Source: ${link('https://doi.org/10.1029/2024GL114506', 'Kim et al. 2025')}, ${link('https://zenodo.org/records/15632211', 'Zenodo')} (CC BY 4.0).` },
  { id: 'iron', label: 'Iron in the soil', short: 'Iron oxide', unit: '% by weight', when: '1998–1999', domain: [2, 24], digits: 0, ramp: [[30, 30, 50], [90, 60, 90], [170, 80, 80], [230, 140, 70], [255, 230, 150]], value: iron, grid: [360, 180], smooth: true, note: `High in the dark seas, which are old lava, and low in the bright highlands. Measured from gamma rays in squares of about 60 km, evened out a little. Source: ${LP}.` },
  { id: 'titanium', label: 'Titanium in the soil', short: 'Titanium oxide', unit: '% by weight', when: '1998–1999', domain: [0, 10], digits: 0, ramp: [[24, 30, 44], [40, 80, 110], [70, 140, 140], [170, 200, 120], [255, 245, 170]], value: titanium, grid: [360, 180], smooth: true, note: `Splits the lava seas into kinds: Tranquillitatis, where Apollo 11 landed, is rich in it. Measured from gamma rays in squares of about 60 km, evened out a little. Source: ${LP}.` },
  { id: 'thorium', label: 'Thorium in the soil', short: 'Thorium', unit: 'parts per million', when: '1998–1999', domain: [0, 11], digits: 0, ramp: [[24, 22, 40], [70, 40, 110], [150, 50, 130], [230, 100, 100], [255, 220, 140]], value: thorium, grid: [360, 180], smooth: true, note: `A radioactive metal that marks the last part of the Moon’s magma ocean to harden. It is gathered on the near side, around Oceanus Procellarum, and its heat may be why most lava came out there. Measured from gamma rays in squares of about 60 km, evened out a little. Source: ${LP}.` },
];

// ---------------------------------------------------------------- things that happened
const place = (lat: number, lon: number) => `${Math.abs(lat).toFixed(0)}°${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(0)}°${lon < 0 ? 'W' : 'E'}`;
const DEEPC: RGBA4 = [120, 150, 255, 200], SHALLOWC: RGBA4 = [255, 140, 90, 255], FLASH: RGBA4 = [255, 240, 150, 220], CRATER: RGBA4 = [120, 255, 200, 255];
export const quakes = (t: number): Drawing => ({
  dots: [
    ...(DEEP as [number, number, number | null, number | null, number | null][]).map(([lat, lon, km, eLat, eLon]) => ({ lon, lat, color: DEEPC, radius: 4, tip: `<b>Deep moonquakes</b> <span class="dim">${place(lat, lon)}</span><br>${km == null ? 'Depth not known' : `About ${km} km down`}. They repeat here as Earth’s tides squeeze the Moon.${Math.max(eLat ?? 0, eLon ?? 0) > 15 ? '<br>Placed only very roughly.' : ''}` })),
    ...SHALLOW.filter((q) => q[0] * DAY <= t).map(([d, lat, lon, mag]) => ({ lon, lat, color: SHALLOWC, radius: 4 + 1.2 * (mag ?? 1), tip: `<b>Shallow moonquake</b> <span class="dim">${dayText(d * DAY)}</span><br>${mag == null ? '' : `Magnitude about ${mag}`}` })),
  ],
});
export const flashes = (t: number): Drawing => ({
  dots: (FLASHES as [number, number, number, string][]).filter((f) => f[0] * DAY <= t).map(([d, lat, lon, kind]) => ({ lon, lat, color: FLASH, radius: 3.5, tip: `<b>Impact flash</b> <span class="dim">${dayText(d * DAY)}</span><br>${/unk|^spo/i.test(kind) ? 'A stray meteoroid, not tied to a known shower' : `Probably from this meteor shower: ${kind.replace('?', '')}`}` })),
});
const craterTime = (c: (typeof NEW_CRATERS)[number]) => Date.parse(String(c[4]));
export const craters = (t: number): Drawing => ({
  dots: NEW_CRATERS.filter((c) => craterTime(c) <= t).map((c) => ({ lon: c[1] as number, lat: c[0] as number, color: CRATER, radius: 5 + (c[2] as number) / 50, tip: `<b>New crater, ${c[2]} m wide</b><br>Made between ${dayText(Date.parse(String(c[3])))} and ${dayText(craterTime(c))}` })),
});
const lastFlash = FLASHES[FLASHES.length - 1][0] as number, bigCrater = NEW_CRATERS.reduce((b, c) => (c[2] > b[2] ? c : b));

// ---------------------------------------------------------------- the side facing Earth, and the wake
const around = (p: LL, degrees: number, steps = 120): Vec[] => {
  const x = fromLonLat(...p), e1 = unit(cross([0, 0, 1], x)), e2 = cross(x, e1), c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD);
  return Array.from({ length: steps + 1 }, (_, i) => { const a = (i / steps) * 2 * Math.PI; return add(add([x[0] * c, x[1] * c, x[2] * c], e1, s * Math.cos(a)), e2, s * Math.sin(a)); });
};
const EARTHC: RGBA4 = [120, 190, 255, 220];
export function nearSide(t: number): Drawing {
  const { earth, earthKm } = moonSky(t), edge = around(earth, 90 - Math.asin(KM / earthKm) / RAD).map((v): LL => { const p = toLonLatAlt(v); return [p[0], p[1]]; });
  return {
    ground: splitDateLine(edge).map((path) => ({ path, color: EARTHC, width: 2, tip: 'Edge of the side seen from Earth at this moment' })),
  };
}
export function phaseText(t: number): string {
  const { lit, waxing, fromFull, earthKm } = moonSky(t);
  const name = fromFull < 8 ? 'full Moon' : fromFull > 172 ? 'new Moon' : Math.abs(lit - 0.5) < 0.06 ? (waxing ? 'first quarter' : 'last quarter') : `${waxing ? 'waxing' : 'waning'} ${lit > 0.5 ? 'gibbous' : 'crescent'}`;
  return `${name[0].toUpperCase()}${name.slice(1)}, ${Math.round(lit * 100)}% lit, ${(Math.round(earthKm / 1000) * 1000).toLocaleString('en-US')} km from Earth`;
}
/** Is the Moon inside the long tail of Earth's magnetic bubble? The tail is about 25 to 30 Earth radii to each side where the Moon crosses it, 60 out. */
export const windText = (t: number) => { const a = moonSky(t).fromFull; return a < 22 ? 'At this time the Moon is probably inside the tail of Earth’s magnetic bubble, sheltered from the solar wind, so there may be no wake.' : a < 34 ? 'At this time the Moon is near the edge of the tail of Earth’s magnetic bubble.' : 'At this time the Moon is out in the solar wind.'; };
const WAKE: RGBA4 = [90, 180, 255, 170];
export function wake(sun: LL): Drawing {
  const x = fromLonLat(...sun), back = (v: Vec, d: number): Vec => toLonLatAlt([v[0] - x[0] * d, v[1] - x[1] * d, v[2] - x[2] * d]), ring = around(sun, 90, 48);
  const space: NonNullable<Drawing['space']> = [];
  /** The wind slowly closes in behind: narrower with distance, about one part in eight. */
  const at = (v: Vec, d: number) => back([v[0] * (1 - d / 8), v[1] * (1 - d / 8), v[2] * (1 - d / 8)], d);
  for (let i = 0; i < 48; i += 4) space.push({ path: Array.from({ length: 21 }, (_, k) => at(ring[i], 0.02 + k * 0.25)), color: WAKE, width: 1.5 });
  for (const d of [1, 2, 3, 4, 5]) space.push({ path: ring.map((v) => at(v, d)), color: WAKE, width: 1.2 });
  return { space };
}

const EXTRAS: Extra[] = [
  { id: 'near', label: 'The side facing Earth', on: true, draw: nearSide, legend: '<span><i style="background:rgb(120,190,255)"></i>edge of the side seen from Earth</span>', note: (t) => `${phaseText(t)}. The Moon rocks a little as it goes around, so over time 59% of it can be seen from Earth. Worked out from the Moon’s motion; the mark for Earth, with the spacecraft, is where it stands straight overhead.` },
  { id: 'quakes', label: 'Moonquakes', on: false, draw: quakes, legend: '<span><i style="background:rgb(120,150,255)"></i>deep moonquakes repeat here</span><span><i style="background:rgb(255,140,90)"></i>shallow moonquake</span>', note: (t) => `${t < SHALLOW[0][0] * DAY ? 'No shallow ones had been placed yet at the selected time. ' : ''}Felt by the four stations Apollo left, from 1969 until they were switched off in 1977. All four were on the near side, so the far side is mostly blank. Deep ones start halfway to the center. Shallow ones are rare and stronger; they are shown up to the selected time. Sources: ${link(`${PDS}missions/apollo/seismic_event_catalog.htm`, 'NASA PDS')}, from Nakamura 1979 and 2005.` },
  { id: 'flashes', label: 'Impact flashes', on: false, draw: flashes, legend: '<span><i style="background:rgb(255,240,150)"></i>flash of a meteoroid hitting</span>', note: (t) => `${t < (FLASHES[0][0] as number) * DAY ? 'NASA had not begun watching at the selected time. ' : ''}${FLASHES.length} flashes that NASA filmed on the dark part of the near side from November 2005 to ${dayText(lastFlash * DAY)}, up to the selected time. Twenty or so more have no place in the list. NASA calls it preliminary; places are good to a few degrees at best. Source: ${link('https://www.nasa.gov/meteoroid-environment-office/lunar-impact-monitoring/lunar-impacts/', 'NASA Meteoroid Environment Office')}.` },
  { id: 'craters', label: 'Craters made since 2009', on: true, draw: craters, legend: '<span><i style="background:rgb(120,255,200)"></i>new crater</span>', note: () => `${NEW_CRATERS.length} craters that weren’t in LRO’s first pictures and were in later ones, shown up to the selected time. The largest is ${bigCrater[2]} m wide. LRO has found hundreds more small ones; these are the ones whose effect on ground temperature was studied. Source: ${link('https://zenodo.org/records/19472800', 'Powell et al. 2026, Zenodo')} (CC BY 4.0).` },
  { id: 'wake', label: 'Wake in the solar wind', on: false, globe: true, side: true, draw: (_, sun) => (sun ? wake(sun) : {}), legend: '<span><i style="background:rgb(90,180,255)"></i>empty of solar wind</span>', note: (t) => `With no magnetic field and almost no air, nothing holds the solar wind off. It hits the ground and leaves a hollow behind the Moon. ${windText(t)} The shape is a sketch and the edge of the tail moves with the wind; nothing here is measured at this moment. Around full Moon it crosses the tail for about four to six days.` },
];

// ---------------------------------------------------------------- charts
const W = 288, LEFT = 38, RIGHT = 8, TOP = 26;
const CURVES: [string, string][] = [['0', 'Equator'], ['30', '30° north and south'], ['60', '60° north and south'], ['85', '85° north and south']], CH = 130;
const cx = (h: number) => LEFT + (h / 24) * (W - LEFT - RIGHT), cy = (v: number) => TOP + (1 - (v + 200) / 330) * CH;
const hourText = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
export const readDay = (k: string, i: number) => `<b>${hourText(i / 4)} by the sun</b>: ${whole(DAY_CURVES[k][i])} °C`;
export function dayChart(): string {
  const line = (k: string) => `<polyline data-line="${k}" class="${k === '0' ? '' : 'other'}" points="${DAY_CURVES[k].map((v, i) => `${cx(i / 4 + 0.125).toFixed(1)},${cy(v).toFixed(1)}`).join(' ')}"/>`;
  return `<label class="pl">Where <select class="day-pick" aria-label="Latitude">${CURVES.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
    <svg viewBox="0 0 ${W} ${TOP + CH + 18}" class="chart-svg" role="img" aria-label="Average ground temperature through one Moon day at four latitudes">
      <text x="${LEFT}" y="11" class="t">Ground temperature <tspan class="u">°C, by hour of the Moon day</tspan></text>
      ${[-200, -100, 0, 100].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${cy(v)}" y2="${cy(v)}" class="${v ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${cy(v) + 3}" text-anchor="end">${whole(v)}</text>`).join('')}
      ${[0, 6, 12, 18, 24].map((h) => `<text x="${cx(h)}" y="${TOP + CH + 13}" text-anchor="${h === 24 ? 'end' : 'middle'}">${['midnight', 'sunrise', 'noon', 'sunset', ''][h / 6]}</text>`).join('')}
      ${[...CURVES].reverse().map(([k]) => line(k)).join('')}<line class="c chart-cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + CH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readDay('0', 48)}</p>
    <p class="hint">One Moon day lasts 29.5 Earth days, so each hour here is 29.5 Earth hours. The ground keeps cooling all night, then heats by over 200 °C in the morning. Averages around the whole Moon, 2009–2015; the other latitudes are gray. Source: ${link('https://doi.org/10.1016/j.icarus.2016.08.012', 'LRO Diviner')}.</p>`;
}
function wireDay(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), pick = root.querySelector<HTMLSelectElement>('.day-pick'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !pick || !out || !line) return;
  pick.addEventListener('change', () => {
    svg.querySelectorAll('polyline').forEach((p) => p.setAttribute('class', p.dataset.line === pick.value ? '' : 'other'));
    const p = svg.querySelector(`polyline[data-line="${pick.value}"]`)!;
    p.parentNode!.insertBefore(p, line); // on top
    out.innerHTML = readDay(pick.value, 48);
    line.setAttribute('visibility', 'hidden');
  });
  wireAcross(root, (x) => { const i = Math.max(0, Math.min(95, Math.floor(((x - LEFT) / (W - LEFT - RIGHT)) * 96))); return [cx(i / 4 + 0.125), readDay(pick.value, i)]; });
}
const GASES: [string, string, string][] = [['he', 'Helium', 'rgb(255,190,90)'], ['ne', 'Neon', 'rgb(240,110,150)'], ['ar', 'Argon', 'rgb(110,180,255)']], AH = 110;
const airTop = Math.ceil(Math.max(...Object.values(AIR).flat().map((v) => v ?? 0)) / 5000) * 5000, ay = (v: number) => TOP + 12 + (1 - v / airTop) * AH;
export const readAir = (h: number) => `<b>${hourText(h)} to ${hourText(h + 1)} by the sun</b>: ${GASES.map(([k, n]) => `${n.toLowerCase()} ${AIR[k][h] == null ? 'not measured' : (Math.round(AIR[k][h]! / 100) * 100).toLocaleString('en-US')}`).join(', ')}`;
export function airChart(): string {
  const line = (k: string, color: string) => `<polyline style="stroke:${color}" points="${AIR[k].flatMap((v, h) => (v == null ? [] : [`${cx(h + 0.5).toFixed(1)},${ay(v).toFixed(1)}`])).join(' ')}"/>`;
  return `<svg viewBox="0 0 ${W} ${TOP + AH + 30}" class="chart-svg" role="img" aria-label="Helium, neon and argon atoms above the Moon by hour of the day">
      <text x="${LEFT}" y="11" class="t">Atoms in the air <tspan class="u">per cm³, 40 to 80 km up</tspan></text>
      ${GASES.map(([, n, c], i) => `<circle cx="${LEFT + 4 + i * 62}" cy="21" r="3" style="fill:${c}"/><text x="${LEFT + 11 + i * 62}" y="24">${n}</text>`).join('')}
      ${[0, 0.5, 1].map((f) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${ay(airTop * f)}" y2="${ay(airTop * f)}" class="${f ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${ay(airTop * f) + 3}" text-anchor="end">${(airTop * f).toLocaleString('en-US')}</text>`).join('')}
      ${[0, 6, 12, 18].map((h) => `<text x="${cx(h)}" y="${TOP + 12 + AH + 14}" text-anchor="middle">${['midnight', 'sunrise', 'noon', 'sunset'][h / 6]}</text>`).join('')}
      ${GASES.map(([k, , c]) => line(k, c)).join('')}<line class="c chart-cross" x1="0" x2="0" y1="${TOP + 12}" y2="${TOP + 12 + AH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readAir(5)}</p>
    <p class="hint">The Moon’s air is so thin that its atoms almost never meet: Earth’s holds about 27 million million million per cm³ at sea level. Gas gathers over the cold night side; argon freezes onto the ground after dark and is let go at sunrise. Averages from November 2013 to April 2014, within 23° of the equator. Source: ${link('https://pds-atmospheres.nmsu.edu/PDS/data/PDS4/LADEE/nms_bundle/', 'NASA LADEE')}; more in ${link('https://doi.org/10.1002/2015GL064120', 'Benna et al. 2015')}.</p>`;
}
const qAxis = timeAxis(Date.UTC(1969, 6, 1), Date.UTC(1977, 9, 1)), QH = 90, qTop = Math.ceil(Math.max(...QUAKE_MONTHS.map((m) => m[0] + m[1] + m[2])) / 50) * 50, qy = (v: number) => TOP + (1 - v / qTop) * QH;
const monthTime = (i: number) => Date.UTC(1969, 6 + i, 1);
export const readQuakes = (i: number) => { const [deep, hit, shallow, rest] = QUAKE_MONTHS[i]; return `<b>${new Date(monthTime(i)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>: ${deep} deep, ${hit} ${hit === 1 ? 'impact' : 'impacts'}, ${shallow} shallow, ${rest} not sorted`; };
export function quakeChart(): string {
  const w = Math.max(1, qAxis.x(monthTime(1)) - qAxis.x(monthTime(0)) - 0.6);
  return `<svg viewBox="0 0 ${W} ${TOP + QH + 18}" class="chart-svg" role="img" aria-label="Moonquakes and impacts felt each month, 1969 to 1977">
      <text x="${LEFT}" y="11" class="t">Moonquakes and impacts <tspan class="u">felt each month</tspan></text>
      ${[0, qTop / 2, qTop].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${qy(v)}" y2="${qy(v)}" class="${v ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${qy(v) + 3}" text-anchor="end">${v}</text>`).join('')}
      ${QUAKE_MONTHS.map((m, i) => { const x = qAxis.x(monthTime(i)).toFixed(1); return `<rect x="${x}" y="${qy(m[0]).toFixed(1)}" width="${w.toFixed(1)}" height="${(qy(0) - qy(m[0])).toFixed(1)}" style="fill:rgb(120,150,255)"/><rect x="${x}" y="${qy(m[0] + m[1]).toFixed(1)}" width="${w.toFixed(1)}" height="${(qy(m[0]) - qy(m[0] + m[1])).toFixed(1)}" style="fill:rgb(255,240,150)"/>`; }).join('')}
      ${years(qAxis, [1970, 1972, 1974, 1976], TOP + QH + 14)}<line class="c chart-cross" x1="0" x2="0" y1="${TOP}" y2="${TOP + QH}" visibility="hidden"/>
    </svg>
    <div class="chips"><span><i style="background:rgb(120,150,255)"></i>deep moonquake</span><span><i style="background:rgb(255,240,150)"></i>meteoroid impact</span></div>
    <p class="hint chart-read">${readQuakes(6)}</p>
    <p class="hint">The four stations were set up one by one from 1969 to 1972, so early months count less. The shallow ones are too few to draw, and those not sorted are left out of the bars. Source: ${link(`${PDS}missions/apollo/seismic_event_catalog.htm`, 'Apollo seismic event catalog, NASA PDS')}.</p>`;
}

export const MOON: World = withHeight({
  id: 'moon', name: 'the Moon', radiusKm: KM, flat: 1, plain: 'Base map only', load: loadMoon, ready: moonReady, sideZoom: 0, sunTrack,
  measures: MEASURES, extras: EXTRAS,
  charts: [{ id: 'day', title: 'Temperature through a Moon day', html: dayChart, wire: wireDay }, { id: 'air', title: 'The Moon’s thin air', html: airChart, wire: (root) => wireAcross(root, (x) => { const h = Math.max(0, Math.min(23, Math.floor(((x - LEFT) / (W - LEFT - RIGHT)) * 24))); return [cx(h + 0.5), readAir(h)]; }) },
    { id: 'quakes', title: 'Moonquakes, 1969–1977', html: quakeChart, wire: (root) => wireAcross(root, (x) => { const i = Math.max(0, Math.min(QUAKE_MONTHS.length - 1, Math.round((qAxis.t(x) - monthTime(0)) / (30.44 * DAY) - 0.5))); return [qAxis.x(monthTime(i) + 15 * DAY), readQuakes(i)]; }) }],
  credits: `Base maps: ${link('https://astrogeology.usgs.gov', 'USGS Astrogeology')} (NASA LRO and Lunar Orbiter, JAXA Kaguya). They don’t change with time; the temperature, sunlight and spacecraft do.`,
} as World, [-7, 7], 'Lunar Reconnaissance Orbiter, 2009–2013', 'Against a ball 1,737.4 km in radius. The highest and lowest ground are both on the far side: the rim of the giant South Pole–Aitken basin at nearly 11 km, and its floor 9 km down. The dark plains of the near side are low and flat, filled by lava. Averaged over cells about 15 km wide, so peaks come out a little low. Measured with a laser.');
