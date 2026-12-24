// Moons, dwarf planets and asteroids with measurements: heights, rock makeup, Io's volcanoes, Ganymede's magnetic field, Titan's temperature,
// and where the sun stands over each of them, worked out here. Data is baked by scripts/gen-small.py. No map drawing here; see main.ts.
// Longitudes are east positive; the maps are fetched when a world is opened.
import type { TrackRow } from './context';
import { link, magnet, makeField, type Drawing, type Extra, type LL, type Measure, type RGB, type World } from './giants';
import { AURORA_EDGE, HOT_SPOTS, SPIN } from './small.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, DAY = 86400_000, J2000 = Date.UTC(2000, 0, 1, 12);
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

// ---------------------------------------------------------------- where the sun is overhead
/** Orbits around the sun: size (AU), stretch, tilt, mean longitude, closest point, crossing point (degrees), and how each changes a century (JPL, 1800–2050). */
const ORBITS: Record<string, [number[], number[]]> = {
  mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
  pluto: [[39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684], [-0.00031596, 0.0000517, 0.00004818, 145.20780515, -0.04062942, -0.01183482]],
};
/** Asteroids, from one recent day (JPL small-body database, 2026-Jun-09): mean anomaly there, degrees a day; good to about a degree over some decades. */
const EPOCH = 2461200.5 - 2451545;
const ROCKS: Record<string, number[]> = { // size, stretch, tilt, crossing point, closest point from it, mean anomaly, motion
  ceres: [2.765552595, 0.0796922951, 10.588027802, 80.24862682, 73.29421453, 274.4193463761, 0.2143044506],
  vesta: [2.361365965, 0.0902037438, 7.1439255451, 103.701293265, 151.4686478221, 81.1901560769, 0.2716183614],
};
const PARENT: Record<string, string> = { phobos: 'mars', deimos: 'mars', io: 'jupiter', europa: 'jupiter', ganymede: 'jupiter', callisto: 'jupiter', triton: 'neptune', pluto: 'pluto', charon: 'pluto' };
/** Direction of the sun from a world in Earth's equator frame, and its distance (AU). A moon's own distance from its planet hardly matters. */
function toSun(id: string, days: number): { x: number; y: number; z: number; au: number } {
  let a: number, e: number, tilt: number, node: number, peri: number, M: number;
  if (ROCKS[id]) { let n: number; [a, e, tilt, node, peri, M, n] = ROCKS[id]; M += n * (days - EPOCH); }
  else {
    const [k, r] = ORBITS[PARENT[id] ?? 'saturn'], c = days / 36525, v = k.map((x, i) => x + r[i] * c);
    [a, e, tilt] = v; node = v[5]; peri = v[4] - v[5]; M = v[3] - v[4];
  }
  const m = M * RAD; let E = m;
  for (let i = 0; i < 15; i++) E -= (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
  const X = a * (Math.cos(E) - e), Y = a * Math.sqrt(1 - e * e) * Math.sin(E), w = peri * RAD, O = node * RAD, I = tilt * RAD, q = 23.43928 * RAD;
  const p = X * Math.cos(w) - Y * Math.sin(w), s = X * Math.sin(w) + Y * Math.cos(w);
  const x = p * Math.cos(O) - s * Math.cos(I) * Math.sin(O), y = p * Math.sin(O) + s * Math.cos(I) * Math.cos(O), z = s * Math.sin(I), r = Math.hypot(x, y, z);
  return { x: -x / r, y: -(y * Math.cos(q) - z * Math.sin(q)) / r, z: -(y * Math.sin(q) + z * Math.cos(q)) / r, au: r };
}
export interface SmallSky { sun: LL; au: number }
export function smallSky(id: string, t: number): SmallSky {
  const days = (t - J2000) / DAY, c = days / 36525, s = SPIN[id], d = toSun(id, days);
  let ra = s.ra[0] + s.ra[1] * c, dec = s.dec[0] + s.dec[1] * c, pm = s.pm[0] + s.pm[1] * days + (s.pm[2] ?? 0) * days * days;
  for (const [a0, a1, r, q, p] of s.wob) { const a = (a0 + a1 * c) * RAD; ra += r * Math.sin(a); dec += q * Math.cos(a); pm += p * Math.sin(a); }
  const A = ra * RAD, D = dec * RAD, W = pm * RAD;
  // The world's equator crosses Earth's at right ascension 90° + ra; longitudes count from there, less the turn W.
  const n = -Math.sin(A) * d.x + Math.cos(A) * d.y, up = Math.cos(D) * Math.cos(A) * d.x + Math.cos(D) * Math.sin(A) * d.y + Math.sin(D) * d.z;
  const m = -Math.sin(D) * Math.cos(A) * d.x - Math.sin(D) * Math.sin(A) * d.y + Math.cos(D) * d.z;
  return { sun: [lon180((Math.atan2(m, n) - W) / RAD), Math.asin(up) / RAD], au: d.au };
}
/** Three hours either side, every quarter of an hour, like the relay's for the planets. */
const sunTrack = (id: string) => (t: number): TrackRow[] => Array.from({ length: 25 }, (_, i) => { const at = t + (i - 12) * 900_000, [lon, lat] = smallSky(id, at).sun; return [at, lon, lat, 0]; });

// ---------------------------------------------------------------- baked maps
const GRIDS: Record<string, Int16Array> = {}, asked: Record<string, Promise<void> | undefined> = {};
export const setGrid = (name: string, d: Int16Array) => { GRIDS[name] = d; };
function loader(names: string[]) {
  const key = names.join();
  return () => (asked[key] ??= Promise.all(names.map(async (n) => {
    const r = await fetch(`/small/${n}.bin`);
    if (!r.ok) throw new Error(`small/${n}: HTTP ${r.status}`);
    setGrid(n, new Int16Array(await r.arrayBuffer()));
  })).then(() => {}, (e) => { asked[key] = undefined; throw e; }));
}
/** The value at a point: blended between cells, or the cell's own next to a gap. North first, from 180°W. */
export function gridAt(name: string, lon: number, lat: number, blend = true): number | null {
  const g = GRIDS[name];
  if (!g) return null;
  const h = Math.sqrt(g.length / 2), w = h * 2, x = ((((lon + 180) % 360) + 360) % 360) / 360 * w - 0.5, y = ((90 - lat) / 180) * h - 0.5;
  const at = (i: number, j: number) => g[Math.max(0, Math.min(h - 1, j)) * w + ((i + w) % w)], own = at(Math.round(x), Math.round(y));
  if (own === -32768) return null;
  if (!blend) return own;
  const i = Math.floor(x), j = Math.floor(y), c = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)], u = x - i, v = y - j;
  return c.includes(-32768) ? own : (c[0] * (1 - u) + c[1] * u) * (1 - v) + (c[2] * (1 - u) + c[3] * u) * v;
}
const HEIGHT: RGB[] = [[34, 40, 96], [44, 112, 150], [110, 170, 130], [226, 210, 140], [186, 116, 70], [250, 245, 240]];
const height = (name: string, domain: [number, number], when: string, note: string, smooth = true): Measure => ({
  id: 'height', label: 'Height of the ground', short: 'Height', unit: 'km', when, domain, digits: 1, ramp: HEIGHT, grid: [720, 360], smooth, note,
  value: (lon, lat) => { const v = gridAt(name, lon, lat); return v == null ? null : v / 1000; },
});
const cells = (name: string, m: Omit<Measure, 'value' | 'grid' | 'smooth'>, scale: number): Measure => ({ ...m, grid: [180, 90], smooth: false, value: (lon, lat) => { const v = gridAt(name, lon, lat, false); return v == null ? null : v / scale; } });
const WIECZOREK = (id: number) => link(`https://zenodo.org/records/${id}`, 'Wieczorek 2024, Zenodo'), USGS = link('https://astrogeology.usgs.gov/search', 'USGS Astrogeology');
const GRAND = (v: string) => link(`https://sbnarchive.psi.edu/pds3/dawn/grand/${v}/`, 'NASA Dawn gamma-ray and neutron detector');

/** A planet with its height map added in front of its other measurements. */
export function withHeight<T extends World>(w: T, domain: [number, number], when: string, note: string): T {
  const own = loader([w.id]);
  return { ...w, measures: [height(w.id, domain, when, `${note} Source: ${USGS}.`), ...w.measures], load: () => Promise.all([w.load?.(), own()]).then(() => {}), ready: () => (w.ready?.() ?? true) && !!GRIDS[w.id] };
}

// ---------------------------------------------------------------- Titan's temperature
const CASSINI: [number, number] = [Date.UTC(2004, 9, 26), Date.UTC(2017, 8, 11)];
/** Ground temperature, °C, by latitude: a curve through the figures published for the start and end of the Cassini mission, straight between them. */
export function titanTemp(lat: number, share: number): number {
  const mix = (a: number, b: number) => a + (b - a) * share, warm = mix(-12, 25), top = mix(93.8, 92.7), pole = lat > warm ? mix(90, 92) : mix(91, 89);
  const drop = (l: number) => 1 - Math.cos((l - warm) * RAD);
  return top - (top - pole) * (drop(lat) / drop(lat > warm ? 90 : -90)) - 273.15;
}
const cassiniShare = (t: number) => Math.max(0, Math.min(1, (t - CASSINI[0]) / (CASSINI[1] - CASSINI[0])));

// ---------------------------------------------------------------- Europa's temperature
const LATS = 19, HOURS = 200;
/**
 * Temperature (K) of plain ground through one day, by latitude 0, 5 … 90° and time of day (0 = midnight): sunlight in, heat radiated out,
 * and heat stored in and given back by the ground below (`inertia`, J m⁻² K⁻¹ s^-½). Sun over the equator; `days` = length of its day.
 */
export function dayTemps(au: number, albedo: number, inertia: number, glow: number, days: number, cycles = 40): Float32Array {
  const out = new Float32Array(LATS * HOURS), N = 26, dz = 0.25, dt = 1 / HOURS, sig = 5.670374e-8 * glow, scale = inertia * Math.sqrt(Math.PI / (days * 86400));
  for (let j = 0; j < LATS; j++) {
    const top = (1361 / (au * au)) * (1 - albedo) * Math.cos(j * 5 * RAD), T = new Float64Array(N).fill(Math.max(30, 0.9 * (top / Math.PI / sig) ** 0.25)), old = new Float64Array(N);
    for (let c = 0; c < cycles; c++) for (let k = 0; k < HOURS; k++) {
      old.set(T);
      const sun = top * Math.max(0, -Math.cos(2 * Math.PI * k * dt));
      T[0] += ((dt * 2 * Math.PI) / dz) * ((old[1] - old[0]) / dz + (sun - sig * old[0] ** 4) / scale);
      for (let i = 1; i < N - 1; i++) T[i] += ((dt * Math.PI) / (dz * dz)) * (old[i - 1] - 2 * old[i] + old[i + 1]);
      T[N - 1] = T[N - 2]; // nothing flows in from deep down
      if (c === cycles - 1) out[j * HOURS + k] = T[0];
    }
  }
  return out;
}
let europa: Float32Array | null = null;
/** °C at a place whose local time is `hour` (0–24). Albedo and inertia: averages of Lange et al. 2026, from Galileo; emissivity as they assumed. */
export function europaTemp(lat: number, hour: number): number {
  europa ??= dayTemps(5.2, 0.64, 56, 0.9, 3.5512);
  const y = Math.min(LATS - 1.001, Math.abs(lat) / 5), x = (((hour / 24) * HOURS) % HOURS + HOURS) % HOURS, j = Math.floor(y), i = Math.floor(x), u = x - i;
  const row = (r: number) => europa![r * HOURS + i] * (1 - u) + europa![r * HOURS + ((i + 1) % HOURS)] * u;
  return row(j) * (1 - y + j) + row(j + 1) * (y - j) - 273.15;
}

// ---------------------------------------------------------------- Io and Ganymede
export const hotSpots = (): Drawing => ({ dots: HOT_SPOTS.map(([lat, lon, name, seen, fresh]) => ({ lon, lat, color: (fresh ? [255, 235, 120, 235] : [255, 110, 50, 225]) as RGBA4, radius: 2.5 + Math.sqrt(seen) * 1.1,
  tip: `<b>${name || 'Unnamed hot spot'}</b><br>Seen glowing on ${seen} of Juno’s orbits${fresh ? '<br>First found by Juno' : ''}` })) });
/** Kivelson et al. 2002: Ganymede's own magnet, nT at the ground; longitudes from the meridian facing Jupiter. */
const GANYMEDE_FIELD = makeField([['g', 1, 0, -711], ['g', 1, 1, 46.8], ['h', 1, 1, 22.3]], 2000);
const GANYMEDE_MAGNET = magnet(GANYMEDE_FIELD, 1, [[1.25, [120, 190, 255]], [1.5, [150, 230, 190]], [1.9, [255, 215, 130]]]);
export const auroraEdge = (): Drawing => ({ ground: ([1, 2] as const).map((k) => ({ path: AURORA_EDGE.map((r): LL => [r[0], r[k]]), color: [130, 255, 190, 230], width: 2.2, tip: `<b>Edge of ${k === 1 ? 'the northern' : 'the southern'} polar cap</b><br>The aurora glows near this line` })) });

// ---------------------------------------------------------------- the worlds
const world = (id: string, name: string, radiusKm: number, flat: number, files: string[], rest: Partial<World> = {}): World => ({
  id, name, radiusKm, flat, plain: 'Base map only', sideZoom: 0, sunTrack: sunTrack(id), measures: [], charts: [],
  ...(files.length ? { load: loader(files), ready: () => files.every((f) => !!GRIDS[f]) } : {}),
  credits: `Base maps: ${USGS}. They don’t change with time; the sunlight and spacecraft do. Where the sun stands is worked out from the ${link('https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/', 'IAU’s spin for this world')} and its orbit.`, ...rest,
});
const extra = (x: Omit<Extra, 'note'> & { note: string }): Extra => ({ ...x, note: () => x.note });
export const SMALL_WORLDS: World[] = [
  world('phobos', 'Phobos', 11.08, 1, ['phobos'], { measures: [height('phobos', [-3, 3], 'from Mars Express pictures', `Against a ball 11.1 km in radius. Phobos is so lumpy (26 by 23 by 18 km) that its two ends stand some 2 km above it; Stickney is the deep dent on the west side. Source: ${USGS}, from Mars Express (Willner et al. 2014).`)] }),
  world('deimos', 'Deimos', 6.2, 1, []),
  world('ceres', 'Ceres', 469.7, 0.925, ['ceres', 'ceres-water', 'ceres-iron'], { measures: [
    height('ceres', [-6, 6], 'Dawn, 2015–2016', `Against a smooth flattened ball, 482 by 446 km in radius. Kerwan, the wide shallow basin near 124°E, is the oldest clear crater; Ahuna Mons is the lone 4 km mountain near 44°W. Fine detail is smoothed to about 6 km. Source: Dawn pictures, as harmonics by ${WIECZOREK(10812848)} (CC BY 4.0).`),
    cells('ceres-water', { id: 'water', label: 'Water in the soil', short: 'Water', unit: '% by weight', when: 'Dawn, 2015–2016', domain: [16, 29], digits: 0, ramp: [[60, 40, 30], [150, 110, 70], [170, 190, 170], [90, 170, 220], [220, 245, 255]],
      note: `Hydrogen in the top meter or so, counted as if all of it were water. It rises toward the poles, which fits ice lying close under dry soil there; near the equator the ice is deeper and most of this is water bound in minerals. Smoothed over about 20°. Source: ${GRAND('DWNCGRD_2')}, 2017.` }, 10),
    cells('ceres-iron', { id: 'iron', label: 'Iron in the soil', short: 'Iron', unit: '% by weight', when: 'Dawn, 2015–2016', domain: [13, 17.5], digits: 1, ramp: [[40, 40, 70], [90, 90, 120], [170, 130, 100], [225, 130, 70], [255, 220, 150]],
      note: `In the top few tens of centimeters. Less toward the poles, where ice takes up the room. Each square is about 20° across, so craters don’t show. Source: ${GRAND('DWNCGRD_2')}, 2017.` }, 10),
  ] }),
  world('vesta', 'Vesta', 261, 0.8, ['vesta', 'vesta-hydrogen'], { measures: [
    height('vesta', [-20, 16], 'Dawn, 2011–2012', `Against a smooth flattened ball, 285 by 229 km in radius. One huge blow dug out the south: Rheasilvia, 500 km wide, with a peak in the middle that rivals Olympus Mons. The grooves around the equator came from the same shock. Source: Dawn pictures, as harmonics by ${WIECZOREK(10820681)} (CC BY 4.0).`),
    cells('vesta-hydrogen', { id: 'hydrogen', label: 'Hydrogen in the soil', short: 'Hydrogen', unit: 'parts per million', when: 'Dawn, 2011–2012', domain: [0, 400], digits: 0, ramp: [[40, 34, 40], [70, 70, 120], [70, 140, 170], [150, 210, 170], [255, 250, 200]],
      note: `Vesta is dry rock, so its hydrogen came from outside: dark, water-bearing meteorites that hit slowly and stayed. The rich area has the darkest ground. The Rheasilvia basin, freshly dug, has almost none. Each reading blurs some 300 km. Source: ${GRAND('DWNVGRD_2')}.` }, 1),
  ] }),
  world('io', 'Io', 1821.6, 1, [], { extras: [extra({ id: 'hotspots', label: 'Volcanoes glowing', on: true, draw: hotSpots, legend: '<span><i style="background:rgb(255,110,50)"></i>known before Juno</span><span><i style="background:rgb(255,235,120)"></i>new; larger: seen more often</span>',
    note: `${HOT_SPOTS.length} hot spots that NASA’s Juno saw in infrared on twelve of its passes, 2017–2021; ${HOT_SPOTS.filter((h) => h[4]).length} of them weren’t in older lists. Jupiter’s pull kneads Io and keeps its rock molten. Not every volcano erupts at once, and Juno saw the poles better than most of the equator. Source: ${link('https://zenodo.org/records/7487894', 'Zambon et al. 2022, Zenodo')} (CC BY 4.0).` })] }),
  world('europa', 'Europa', 1560.8, 1, [], { measures: [{
    id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'worked out for the selected time', domain: [-210, -140], digits: 0, ramp: [[20, 20, 60], [60, 60, 150], [150, 80, 160], [235, 130, 90], [255, 235, 160]], grid: [180, 90], smooth: true,
    frame: (t) => Math.round(smallSky('europa', t).sun[0] / 2), value: (lon, lat, frame = 0) => europaTemp(lat, 12 + (lon - frame * 2) / 15),
    note: `A calculation, not a measurement: sunlight warms the ice, and it cools through a night of nearly two Earth days. It uses the average reflectivity (0.64) and heat storage that ${link('https://arxiv.org/abs/2604.14374', 'Lange et al. 2026')} worked out from NASA’s Galileo spacecraft. Real ground differs by some 10 °C from place to place, as darker ice gets warmer. Left out: the hours in Jupiter’s shadow, the slight seasons and the changing distance to the sun.`,
  }] }),
  world('ganymede', 'Ganymede', 2631.2, 1, [], {
    magnet: GANYMEDE_MAGNET,
    linesNote: `The only moon known to make its own magnetic field, from a molten iron core. These lines are its simple magnet (${link('https://doi.org/10.1006/icar.2002.6834', 'Kivelson et al. 2002')}); north and south are swapped compared with Earth’s today. Farther out Jupiter’s much larger field takes over, which this doesn’t show.`,
    measures: [{ id: 'magnetic', label: 'Magnetic field', short: 'Magnetic field', unit: 'nT', when: 'at the ground, average model', domain: [700, 1450], digits: 0, ramp: [[18, 18, 34], [50, 50, 120], [60, 130, 170], [150, 210, 140], [255, 240, 150]], grid: [360, 180], smooth: true,
      value: (lon, lat) => GANYMEDE_MAGNET.strength(lon, lat) * 1e5, note: `Ganymede’s own field, twice as strong near the poles as at the equator, and some 40 times weaker than Earth’s. Jupiter’s field, about 120 nT here, and the small one it stirs up in the salty ocean under the ice aren’t counted. Source: ${link('https://doi.org/10.1006/icar.2002.6834', 'Kivelson et al. 2002')}, from NASA’s Galileo.` }],
    extras: [extra({ id: 'aurora', label: 'Edges of the polar caps', on: true, draw: auroraEdge, legend: '<span><i style="background:rgb(130,255,190)"></i>edge of its own field; aurora</span>',
      note: `Between the two lines, Ganymede’s field loops back to itself and shields the ground. Poleward of them it joins Jupiter’s, and particles rain down. Its auroras glow along these edges. A computer model of Juno’s pass on 7 June 2021; the lines rock by several degrees as Jupiter turns. Source: ${link('https://zenodo.org/records/7096938', 'Duling et al. 2022, Zenodo')} (CC BY 4.0).` })],
  }),
  world('callisto', 'Callisto', 2410.3, 1, []),
  world('mimas', 'Mimas', 198.2, 0.92, []),
  world('enceladus', 'Enceladus', 252.1, 0.97, ['enceladus'], { measures: [height('enceladus', [-2.2, 2.2], 'Cassini, 2005–2017', `Against a smooth ball stretched toward Saturn, 256.6 by 251.4 by 248.3 km in radius. The south pole, where the geysers are, lies in a hollow. The wide dents elsewhere aren’t craters; the ice may be thinner beneath them. Source: Cassini pictures, as harmonics by ${WIECZOREK(10813481)} (CC BY 4.0).`)] }),
  world('tethys', 'Tethys', 531.1, 0.98, []),
  world('dione', 'Dione', 561.4, 1, []),
  world('rhea', 'Rhea', 763.8, 1, []),
  world('titan', 'Titan', 2574.7, 1, ['titan'], { measures: [
    { id: 'temp', label: 'Ground temperature', short: 'Ground temperature', unit: '°C', when: 'Cassini, 2004–2017', domain: [-184, -179], digits: 1, ramp: [[24, 28, 70], [60, 80, 150], [110, 150, 170], [225, 190, 120], [255, 240, 190]], grid: [90, 180], smooth: true,
      frame: (t) => Math.round(cassiniShare(t) * 50), value: (_lon, lat, frame = 50) => titanTemp(lat, frame / 50),
      whenAt: (t) => (t < CASSINI[0] ? 'as Cassini first found it, 2004' : t > CASSINI[1] ? 'as Cassini last found it, 2017' : 'at the selected time'),
      note: `The thick air evens it out: only 1 to 4 °C between the equator and the poles, and hardly any change from day to night. The warmest latitude followed the sun north, from 12°S to 25°N. We draw a smooth curve through the figures published for the start and end of the mission, and a straight change between them; longitude makes no difference here. Source: ${link('https://meetingorganizer.copernicus.org/EGU2019/EGU2019-10583.pdf', 'Jennings et al. 2019')}, Cassini infrared.` },
    height('titan', [-0.7, 0.6], 'Cassini, 2004–2017', `Against a ball 2,574.8 km in radius, very smoothed: only shapes thousands of kilometers wide show, because radar crossed Titan in narrow strips. The poles are low, and the methane seas lie there. Source: ${WIECZOREK(10806604)}, from Corlies et al. 2017 (CC BY 4.0).`),
  ] }),
  world('iapetus', 'Iapetus', 734.5, 0.955, []),
  world('phoebe', 'Phoebe', 106.5, 1, []),
  world('triton', 'Triton', 1353.4, 1, []),
  world('pluto', 'Pluto', 1188.3, 1, ['pluto'], { measures: [height('pluto', [-3, 4], 'New Horizons, July 2015', `Against a ball 1,188.3 km in radius. Sputnik Planitia, the smooth nitrogen glacier, lies in a basin about 2 km lower than the land around it, with water-ice mountains along its shore. Only the side seen in the 2015 flyby is measured. Source: ${USGS}, from New Horizons (Schenk et al. 2018).`)] }),
  world('charon', 'Charon', 606, 1, ['charon'], { measures: [height('charon', [-8, 5], 'New Horizons, July 2015', `Against a ball 606 km in radius. A belt of canyons crosses the middle, perhaps from an ocean inside that froze and swelled; the plains south of it are smoother. Only the side seen in the 2015 flyby is measured, and the edges are the least certain. Source: ${USGS}, from New Horizons (Schenk et al. 2018).`)] }),
];
