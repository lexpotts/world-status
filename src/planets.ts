// Other worlds: base maps from the USGS Astrogeology planetary WMS, plus a short
// list of landmark features per body (landers and every other mission: shared/missions.mjs).
// The Sun is special (see sun.ts): live
// images in many channels, wrapped onto its Earth-facing side.
import { HUBBLE_CREDIT } from './giants';
import { CLOUD_MAPS } from './jupiter';
import { OUTER_MAPS } from './outer';
import { DEFAULT_SUN_CHANNEL, SUN_CHANNELS } from './sun';

export interface PlanetLayer {
  id: string; label: string;
  /** Our own copy of a dated map (public/), instead of USGS tiles; with who to credit and where its moving landmarks are. */
  image?: string; date?: string; credit?: string; features?: Feature[];
}
export interface Feature { name: string; lat: number; lon: number; kind: 'landing' | 'feature' | 'region'; note: string }
/** Sharp pictures of a small area, shown over the base map from `min` zoom on: west, south, east, north. */
export interface Closeup { id: string; tiles: string; bounds: [number, number, number, number]; min: number; max: number }
const ROVER_MAPS = 'https://mars.nasa.gov/mmgis-maps/';
/** NASA's public rover maps, widest first. Their rows are counted from the south. */
export const CLOSEUPS: Record<string, Closeup[]> = {
  mars: [
    { id: 'syrtis', tiles: `${ROVER_MAPS}M20/Layers/HMC_13E10_co5_colorcorrect_rect/{z}/{x}/{y}.png`, bounds: [67.5, 15.01, 78.74, 29.99], min: 7, max: 12 },
    { id: 'gale', tiles: `${ROVER_MAPS}MSL/Layers/MSL_CTX_ortho_mosaic_6m/{z}/{x}/{y}.png`, bounds: [135.98, -7.84, 139.48, -3.4], min: 7, max: 13 },
    { id: 'jezero', tiles: `${ROVER_MAPS}M20/Layers/M20_HiRISE_RGB_CTX_mosaic_25cm_v7_Merge_LERC_clip/{z}/{x}/{y}.png`, bounds: [77.158, 18.238, 77.511, 18.52], min: 10, max: 19 },
    { id: 'curiosity', tiles: `${ROVER_MAPS}MSL/Layers/MSL_Gale_HiRISE-LRGB_78quads/{z}/{x}/{y}.png`, bounds: [137.327, -4.875, 137.478, -4.556], min: 10, max: 18 },
  ],
};
export interface Body {
  id: string;
  name: string;
  /** Grouping in the selector. */
  family: string;
  /** USGS mapfile path, e.g. "mars/mars_simp_cyl". */
  map: string;
  layers: PlanetLayer[];
  /** Layer shown first (default: the first one). */
  defaultLayer?: string;
  /** Base maps are dated images: the "auto" layer shows the one closest to the time control. */
  dated?: boolean;
  /** The Sun: images from Helioviewer instead of USGS tiles; follows the time control. */
  sun?: boolean;
  maxzoom: number;
  facts: string;
  features: Feature[];
}

const L = (id: string, label: string): PlanetLayer => ({ id, label });
const feat = (name: string, lat: number, lon: number, note: string): Feature => ({ name, lat, lon, kind: 'feature', note });

const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const JUPITER_MAPS: PlanetLayer[] = [...CLOUD_MAPS].reverse().map((m) => {
  const cassini = m.id === 'cassini';
  return {
    id: m.id, label: `${longDate(m.date)} · ${cassini ? 'Cassini flyby' : 'Hubble'}`, date: m.date, image: `/jupiter/${m.id}.jpg`,
    credit: cassini ? 'NASA/JPL/Space Science Institute (PIA07782)' : HUBBLE_CREDIT,
    features: [feat('Great Red Spot', m.grs[1], m.grs[0], `A storm wider than Earth. It drifts around the planet: this is where it was on ${longDate(m.date)}.`)],
  };
});

const outerMaps = (p: keyof typeof OUTER_MAPS): PlanetLayer[] => [L('auto', 'Closest to the selected time'), ...[...OUTER_MAPS[p]].reverse().map((m) => ({
  id: m.id, label: `${longDate(m.date)} · Hubble`, date: m.date, image: `/${p}/${m.id}.jpg`, credit: HUBBLE_CREDIT,
  features: m.dark ? [feat('Dark spot', m.dark[1], m.dark[0], `A dark storm the size of a continent or larger. They form, drift and fade within a few years: this is where it was on ${longDate(m.date)}.`)] : [],
}))];

export const BODIES: Body[] = [
  {
    id: 'sun', name: 'Sun', family: 'Star', map: '', maxzoom: 6, sun: true,
    layers: SUN_CHANNELS.map((c) => L(String(c.source), c.label)), defaultLayer: String(DEFAULT_SUN_CHANNEL),
    facts: 'Radius 696,000 km · surface ~5,500 °C, corona 1–3 million °C · the equator turns every ~25 days, the poles every ~35',
    // Filled with NOAA's numbered active regions when loaded.
    features: [],
  },
  {
    id: 'mercury', name: 'Mercury', family: 'Planets', map: 'mercury/mercury_simp_cyl', maxzoom: 7,
    layers: [L('MESSENGER', 'MESSENGER mosaic'), L('MESSENGER_Color', 'MESSENGER enhanced color'), L('MARINER', 'Mariner 10')],
    facts: 'Radius 2,440 km · day 176 Earth days · no atmosphere to speak of',
    features: [
      feat('Caloris Basin', 30.5, 162.7, '1,550 km impact basin, one of the largest in the Solar System'),
      feat('Rachmaninoff', 27.6, 57.6, 'Peak-ring basin with young volcanic plains'),
    ],
  },
  {
    id: 'venus', name: 'Venus', family: 'Planets', map: 'venus/venus_simp_cyl', maxzoom: 6,
    layers: [L('MAGELLAN_color', 'Magellan radar (color)'), L('MAGELLAN', 'Magellan radar'), L('MAGELLAN_topography', 'Magellan topography')],
    facts: 'Radius 6,052 km · surface 465 °C, 92 bar · mapped by radar through the clouds',
    features: [
      feat('Maxwell Montes', 65.2, 3.3, 'Highest mountains on Venus, ~11 km'),
      feat('Maat Mons', 0.5, -165.0, 'Largest volcano on Venus'),
      feat('Aphrodite Terra', -5.8, 104.8, 'Continent-sized highland'),
    ],
  },
  {
    id: 'moon', name: 'Moon', family: 'Earth', map: 'earth/moon_simp_cyl', maxzoom: 8,
    layers: [L('LROC_WAC', 'LRO wide-angle mosaic'), L('LOLA_color', 'LOLA elevation (color)'), L('LOLA_Kaguya_Shade', 'LOLA + Kaguya hillshade'), L('KaguyaTC_Ortho', 'Kaguya terrain camera'), L('LO', 'Lunar Orbiter (1960s)')],
    facts: 'Radius 1,737 km · tidally locked: the near side always faces Earth',
    features: [
      feat('Tycho', -43.31, -11.36, 'Young crater with bright rays'),
      feat('Copernicus', 9.62, -20.08, '93 km crater'),
      feat('Shackleton', -89.9, 0, 'South-pole crater with permanently shadowed ice'),
      feat('South Pole–Aitken basin', -53, -169, 'Largest known impact basin on the Moon (~2,500 km)'),
    ],
  },
  {
    id: 'mars', name: 'Mars', family: 'Planets', map: 'mars/mars_simp_cyl', maxzoom: 8,
    layers: [L('MDIM21_color', 'Viking color mosaic'), L('MOLA_color', 'MOLA elevation (color)'), L('HRSC_MOLA_Blend_Hillshade', 'HRSC + MOLA hillshade'), L('THEMIS', 'THEMIS daytime infrared'), L('THEMIS_night', 'THEMIS night infrared'), L('MOLA_THEMIS_blend', 'MOLA + THEMIS blend')],
    facts: 'Radius 3,390 km · day 24 h 37 min · thin CO₂ atmosphere, ~0.6% of Earth’s',
    features: [
      feat('Olympus Mons', 18.65, -133.8, 'Tallest volcano in the Solar System, ~22 km'),
      feat('Valles Marineris', -13.9, -59.2, 'Canyon system 4,000 km long, up to 7 km deep'),
      feat('Hellas Planitia', -42.4, 70.5, 'Impact basin, lowest point on Mars'),
      feat('Tharsis Montes', 1.5, -112.5, 'Line of three giant shield volcanoes'),
    ],
  },
  {
    id: 'jupiter', name: 'Jupiter', family: 'Planets', map: '', maxzoom: 4, dated: true,
    layers: [L('auto', 'Closest to the selected time'), ...JUPITER_MAPS],
    facts: 'Radius 69,911 km · day 9 h 56 min · no surface: these are the cloud tops, near 1 bar and −110 °C',
    features: [feat('Great Blue Spot', -6, -84, 'A knot of strong magnetic field, invisible to the eye. Turn on “Magnetic field strength” to see it.')],
  },
  {
    id: 'saturn', name: 'Saturn', family: 'Planets', map: '', maxzoom: 3, dated: true, layers: outerMaps('saturn'),
    facts: 'Radius 58,232 km · day 10 h 33 min · no surface: these are the cloud tops, near 1 bar and −140 °C',
    features: [feat('Polar hexagon', 75.5, 0, 'A six-sided jet stream around the north pole, wider than two Earths. It has been there since at least 1980.')],
  },
  {
    id: 'uranus', name: 'Uranus', family: 'Planets', map: '', maxzoom: 3, dated: true, layers: outerMaps('uranus'),
    facts: 'Radius 25,362 km · day 17 h 15 min · lies on its side: each pole has 42 years of light, then 42 of dark · −197 °C at 1 bar',
    features: [],
  },
  {
    id: 'neptune', name: 'Neptune', family: 'Planets', map: '', maxzoom: 3, dated: true, layers: outerMaps('neptune'),
    facts: 'Radius 24,622 km · day about 16 h 6 min · the fastest winds of any planet · −201 °C at 1 bar',
    features: [],
  },
  {
    id: 'phobos', name: 'Phobos', family: 'Moons of Mars', map: 'mars/phobos_simp_cyl', maxzoom: 5,
    layers: [L('VIKING', 'Viking mosaic')],
    facts: 'Mean radius 11 km · orbits Mars 3× a day and is slowly spiralling in',
    features: [feat('Stickney', 1, -49, '9 km crater, a third of Phobos’s width')],
  },
  {
    id: 'deimos', name: 'Deimos', family: 'Moons of Mars', map: 'mars/deimos_simp_cyl', maxzoom: 4,
    layers: [L('VIKING', 'Viking mosaic')],
    facts: 'Mean radius 6 km · slowly drifting away from Mars · smoother than Phobos',
    features: [],
  },
  {
    id: 'ceres', name: 'Ceres', family: 'Asteroid belt', map: 'asteroid_belt/ceres_simp_cyl', maxzoom: 6,
    layers: [L('Ceres_FC_global', 'Dawn framing camera')],
    facts: 'Dwarf planet, radius 470 km · largest object in the asteroid belt',
    features: [feat('Occator (bright spots)', 19.8, -120.7, 'Salt deposits from briny water'), feat('Ahuna Mons', -10.5, -43.9, 'Ice volcano, ~4 km high')],
  },
  {
    id: 'vesta', name: 'Vesta', family: 'Asteroid belt', map: 'asteroid_belt/vesta_simp_cyl', maxzoom: 6,
    layers: [L('Dawn_HAMO_global', 'Dawn mosaic')],
    facts: 'Mean radius 263 km · source of the HED meteorites found on Earth',
    features: [feat('Rheasilvia', -72, 86.3, '505 km impact basin with a 22 km central peak')],
  },
  {
    id: 'io', name: 'Io', family: 'Moons of Jupiter', map: 'jupiter/io_simp_cyl', maxzoom: 6,
    layers: [L('SSI_VGR_color', 'Galileo + Voyager color'), L('SSI_color', 'Galileo color'), L('SSI_VGR_bw', 'Galileo + Voyager')],
    facts: 'Radius 1,822 km · the most volcanically active body known',
    features: [feat('Loki Patera', 13, 51, 'Lava lake 200 km across'), feat('Pele', -18.7, 104.7, 'Volcano with a 300 km plume'), feat('Prometheus', -1.5, -153.9, 'Long-lived volcanic plume')],
  },
  {
    id: 'europa', name: 'Europa', family: 'Moons of Jupiter', map: 'jupiter/europa_simp_cyl', maxzoom: 6,
    layers: [L('GALILEO_VOYAGER', 'Galileo + Voyager')],
    facts: 'Radius 1,561 km · ice shell over a global salt-water ocean',
    features: [feat('Pwyll', -25.2, 88.6, 'Young crater with bright rays'), feat('Conamara Chaos', 9.7, 87.3, 'Jumbled ice blocks')],
  },
  {
    id: 'ganymede', name: 'Ganymede', family: 'Moons of Jupiter', map: 'jupiter/ganymede_simp_cyl', maxzoom: 6,
    layers: [L('GALILEO_VOYAGER', 'Galileo + Voyager')],
    facts: 'Radius 2,634 km · largest moon in the Solar System, has its own magnetic field',
    features: [feat('Galileo Regio', 45, -127, 'Ancient dark terrain')],
  },
  {
    id: 'callisto', name: 'Callisto', family: 'Moons of Jupiter', map: 'jupiter/callisto_simp_cyl', maxzoom: 6,
    layers: [L('GALILEO_VOYAGER', 'Galileo + Voyager')],
    facts: 'Radius 2,410 km · most heavily cratered surface known',
    features: [feat('Valhalla', 14.7, -56, 'Multi-ring impact basin ~3,800 km across')],
  },
  {
    id: 'titan', name: 'Titan', family: 'Moons of Saturn', map: 'saturn/titan_simp_cyl', maxzoom: 6,
    layers: [L('CASSINI', 'Cassini ISS mosaic'), L('Titan_ISS_Controlled_Mosaic', 'Cassini controlled mosaic'), L('Titan_HiSAR_Mosaic', 'Cassini radar')],
    facts: 'Radius 2,575 km · thick nitrogen atmosphere, methane lakes and rain',
    features: [feat('Kraken Mare', 68, 50, 'Largest methane sea'), feat('Shangri-La', -10, -165, 'Dark dune field')],
  },
  {
    id: 'enceladus', name: 'Enceladus', family: 'Moons of Saturn', map: 'saturn/enceladus_simp_cyl', maxzoom: 6,
    layers: [L('CASSINI', 'Cassini mosaic'), L('CASSINI_100m', 'Cassini 100 m')],
    facts: 'Radius 252 km · water geysers from the south-polar “tiger stripes”',
    features: [feat('Tiger stripes', -86, 130, 'Fractures venting the subsurface ocean')],
  },
  {
    id: 'mimas', name: 'Mimas', family: 'Moons of Saturn', map: 'saturn/mimas_simp_cyl', maxzoom: 5,
    layers: [L('CASSINI_MIMAS_MOSAIC', 'Cassini mosaic'), L('CASSINI_VOYAGER', 'Cassini + Voyager')],
    facts: 'Radius 198 km · the “Death Star” moon',
    features: [feat('Herschel', -1.4, -111.8, '139 km crater, a third of Mimas’s diameter')],
  },
  { id: 'tethys', name: 'Tethys', family: 'Moons of Saturn', map: 'saturn/tethys_simp_cyl', maxzoom: 5, layers: [L('CASSINI', 'Cassini mosaic')], facts: 'Radius 531 km · almost pure water ice', features: [feat('Odysseus', 32.8, -128.9, '445 km impact basin')] },
  { id: 'dione', name: 'Dione', family: 'Moons of Saturn', map: 'saturn/dione_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 561 km · bright ice cliffs on its trailing side', features: [] },
  { id: 'rhea', name: 'Rhea', family: 'Moons of Saturn', map: 'saturn/rhea_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 764 km · Saturn’s second-largest moon', features: [] },
  { id: 'iapetus', name: 'Iapetus', family: 'Moons of Saturn', map: 'saturn/iapetus_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 735 km · one dark and one bright hemisphere, plus an equatorial ridge', features: [feat('Cassini Regio', -28.1, -92.6, 'Dark leading hemisphere')] },
  { id: 'phoebe', name: 'Phoebe', family: 'Moons of Saturn', map: 'saturn/phoebe_simp_cyl', maxzoom: 5, layers: [L('CASSINI', 'Cassini mosaic')], facts: 'Mean radius 107 km · circles Saturn backward · probably captured from farther out', features: [] },
  {
    id: 'triton', name: 'Triton', family: 'Moons of Neptune', map: 'neptune/triton_simp_cyl', maxzoom: 6, layers: [L('TRITON_VOYAGER2', 'Voyager 2 mosaic')],
    facts: 'Radius 1,353 km · circles Neptune backward · nitrogen geysers · −235 °C, among the coldest ground known · the north was dark and not seen in 1989', features: [],
  },
  {
    id: 'pluto', name: 'Pluto', family: 'Kuiper belt', map: 'pluto/pluto_simp_cyl', maxzoom: 5,
    layers: [L('NEWHORIZONS_PLUTO_MOSAIC', 'New Horizons mosaic'), L('NEWHORIZONS_PLUTO_ClrSHADE', 'New Horizons color shaded')],
    facts: 'Dwarf planet, radius 1,188 km · nitrogen-ice glaciers · visited by New Horizons in 2015',
    features: [feat('Sputnik Planitia', 25, 175, 'Heart-shaped nitrogen-ice plain'), feat('Wright Mons', -21, 173, 'Possible ice volcano')],
  },
  { id: 'charon', name: 'Charon', family: 'Kuiper belt', map: 'pluto/charon_simp_cyl', maxzoom: 5, layers: [L('NEWHORIZONS_CHARON_MOSAIC', 'New Horizons mosaic'), L('NEWHORIZONS_CHARON_ClrSHADE', 'New Horizons color shaded')], facts: 'Radius 606 km · half Pluto’s size; the two orbit each other', features: [feat('Mordor Macula', 82, 0, 'Reddish north-polar cap')] },
];

/** The base map actually drawn: "auto" is the dated map closest to `t`. */
export function shownLayer(b: Body, id: string, t: number): PlanetLayer {
  const l = b.layers.find((x) => x.id === id) ?? b.layers[0];
  if (!b.dated || l.image) return l;
  const gap = (x: PlanetLayer) => Math.abs(Date.parse(x.date!) - t);
  return b.layers.filter((x) => x.image).reduce((a, x) => (gap(x) < gap(a) ? x : a));
}

export const bodyById = (id: string) => BODIES.find((b) => b.id === id);

/** Spherical mercator y (0..1 from north) → latitude. */
export const mercLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/** Lon/lat box of a web-mercator tile. */
export function tileBounds(z: number, x: number, y: number) {
  const n = 2 ** z;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: mercLat(y / n), south: mercLat((y + 1) / n) };
}

/** Whole-planet pictures (left edge 180°W, plate carrée) that `planetimg://<key>/z/x/y` cuts tiles from. */
type Picture = CanvasImageSource & { width: number; height: number };
export const planetImages = new Map<string, Picture>();
/** Keep a picture for tile cutting, as a copy in main memory: cutting strips from one the GPU holds takes seconds. */
export function addPlanetImage(key: string, img: Picture) {
  const copy = new OffscreenCanvas(img.width, img.height);
  copy.getContext('2d', { willReadFrequently: true })!.drawImage(img, 0, 0);
  planetImages.set(key, copy);
}
/** Half, quarter… size copies, so far-out tiles don't have to shrink the whole picture strip by strip. */
const smaller = new WeakMap<object, Picture[]>();
function atScale(img: Picture, width: number): Picture {
  let levels = smaller.get(img as object);
  if (!levels) smaller.set(img as object, levels = [img]);
  let i = 0;
  while (levels[i].width >= width * 2) {
    if (!levels[i + 1]) {
      const from = levels[i], half = new OffscreenCanvas(from.width >> 1, from.height >> 1);
      half.getContext('2d', { willReadFrequently: true })!.drawImage(from, 0, 0, half.width, half.height);
      levels.push(half);
    }
    i++;
  }
  return levels[i];
}
export async function imageTile(url: string): Promise<ArrayBuffer> {
  const m = url.match(/^planetimg:\/\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)$/);
  const full = m && planetImages.get(m[1]);
  if (!full) throw new Error(`no planet image for ${url}`);
  const img = atScale(full, 256 * 2 ** +m[2]);
  const z = +m[2], x = +m[3], y = +m[4], n = 2 ** z, { west, east } = tileBounds(z, x, y);
  const out = new OffscreenCanvas(256, 256), c = out.getContext('2d', { willReadFrequently: true })!;
  const sx = ((west + 180) / 360) * img.width, sw = ((east - west) / 360) * img.width, row = (v: number) => ((90 - mercLat(v)) / 180) * img.height;
  for (let r = 0; r < 256; r++) {
    // The strip of the picture this row of pixels covers, at least one line thick.
    const a = row((y + r / 256) / n), b = row((y + (r + 1) / 256) / n), h = Math.max(1, b - a), top = Math.max(0, Math.min(img.height - h, (a + b - h) / 2));
    c.drawImage(img, sx, top, sw, h, 0, r, 256, 1);
  }
  return (await out.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

/**
 * MapLibre protocol handler: `usgs://<map path>|<layer>/<z>/<x>/<y>`.
 * USGS serves plate carrée (lon/lat) images, so we fetch the tile's lon/lat box
 * and stretch rows into web-mercator spacing.
 */
export async function usgsTile(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const m = url.match(/^usgs:\/\/([\w/]+)\|(\w+)\/(\d+)\/(\d+)\/(\d+)$/);
  if (!m) throw new Error(`bad usgs url ${url}`);
  const [, mapPath, layer, zs, xs, ys] = m;
  const z = +zs, x = +xs, y = +ys, n = 2 ** z;
  const { west, east, north, south } = tileBounds(z, x, y);
  const SRC_H = 512;
  const wms = `https://planetarymaps.usgs.gov/cgi-bin/mapserv?map=/maps/${mapPath}.map&SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap` +
    `&LAYERS=${layer}&STYLES=&SRS=EPSG:4326&BBOX=${west},${south},${east},${north}&WIDTH=256&HEIGHT=${SRC_H}&FORMAT=image/jpeg`;
  // The server drops a request now and then: ask once more before leaving a hole in the picture.
  const get = () => fetch(wms, { signal }).then((r) => { if (!r.ok) throw new Error(`USGS HTTP ${r.status}`); return r; });
  const res = await get().catch(async (e) => { if (signal.aborted) throw e; await new Promise((done) => setTimeout(done, 1000)); return get(); });
  const bmp = await createImageBitmap(await res.blob());
  const out = new OffscreenCanvas(256, 256);
  const c = out.getContext('2d')!;
  for (let r = 0; r < 256; r++) {
    const lat = mercLat((y + (r + 0.5) / 256) / n);
    const sy = Math.min(SRC_H - 1, Math.max(0, ((north - lat) / (north - south)) * SRC_H));
    c.drawImage(bmp, 0, Math.floor(sy), 256, 1, 0, r, 256, 1);
  }
  bmp.close();
  return (await out.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer();
}
