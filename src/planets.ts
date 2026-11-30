// Other worlds: base maps from the USGS Astrogeology planetary WMS, plus a short
// list of landing sites and landmark features per body. The Sun is special (see sun.ts): live
// images in many channels, wrapped onto its Earth-facing side.
import { DEFAULT_SUN_CHANNEL, SUN_CHANNELS } from './sun';

export interface PlanetLayer { id: string; label: string }
export interface Feature { name: string; lat: number; lon: number; kind: 'landing' | 'feature' | 'region'; note: string }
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
  /** The Sun: images from Helioviewer instead of USGS tiles; follows the time control. */
  sun?: boolean;
  maxzoom: number;
  facts: string;
  features: Feature[];
}

const L = (id: string, label: string): PlanetLayer => ({ id, label });
const land = (name: string, lat: number, lon: number, note: string): Feature => ({ name, lat, lon, kind: 'landing', note });
const feat = (name: string, lat: number, lon: number, note: string): Feature => ({ name, lat, lon, kind: 'feature', note });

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
      land('MESSENGER impact', 54.4, -149.9, 'Spacecraft deliberately crashed, 30 Apr 2015'),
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
      land('Venera 7', -5, -9, 'First soft landing on another planet, 15 Dec 1970'),
      land('Venera 9', 31.0, -68.4, 'First images from the surface of Venus, 1975'),
      land('Venera 13', -7.5, -57, 'First color images from the surface, 1982'),
      land('Vega 1', 7.2, 177.8, 'Lander + balloon, 1985'),
    ],
  },
  {
    id: 'moon', name: 'Moon', family: 'Earth', map: 'earth/moon_simp_cyl', maxzoom: 8,
    layers: [L('LROC_WAC', 'LRO wide-angle mosaic'), L('LOLA_color', 'LOLA elevation (color)'), L('LOLA_Kaguya_Shade', 'LOLA + Kaguya hillshade'), L('KaguyaTC_Ortho', 'Kaguya terrain camera'), L('LO', 'Lunar Orbiter (1960s)')],
    facts: 'Radius 1,737 km · tidally locked: the near side always faces Earth',
    features: [
      land('Apollo 11', 0.674, 23.473, 'First humans on the Moon, 20 Jul 1969'),
      land('Apollo 12', -3.012, -23.422, 'Nov 1969, next to Surveyor 3'),
      land('Apollo 14', -3.645, -17.471, 'Fra Mauro, Feb 1971'),
      land('Apollo 15', 26.132, 3.634, 'First Lunar Roving Vehicle, Jul 1971'),
      land('Apollo 16', -8.973, 15.5, 'Descartes highlands, Apr 1972'),
      land('Apollo 17', 20.191, 30.772, 'Last crewed landing, Dec 1972'),
      land('Luna 9', 7.08, -64.37, 'First soft landing on the Moon, Feb 1966'),
      land('Chang’e 3 / Yutu', 44.12, -19.51, 'Lander + rover, Dec 2013'),
      land('Chang’e 4 / Yutu-2', -45.44, 177.6, 'First landing on the far side, Jan 2019'),
      land('Chang’e 5', 43.06, -51.92, 'Sample return, Dec 2020'),
      land('Chang’e 6', -41.64, -153.99, 'First far-side sample return, Jun 2024'),
      land('Chandrayaan-3', -69.37, 32.32, 'First landing near the south pole, Aug 2023'),
      land('SLIM', -13.32, 25.25, 'Japan’s precision landing, Jan 2024'),
      land('IM-1 Odysseus', -80.13, 1.44, 'First commercial landing, Feb 2024'),
      land('Blue Ghost M1', 18.56, 61.81, 'Mare Crisium, Mar 2025'),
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
      land('Viking 1', 22.27, -47.95, 'First successful Mars landing, Jul 1976'),
      land('Viking 2', 47.64, 134.29, 'Utopia Planitia, Sep 1976'),
      land('Mars Pathfinder', 19.13, -33.22, 'Sojourner rover, Jul 1997'),
      land('Spirit', -14.57, 175.47, 'Gusev crater, 2004–2010'),
      land('Opportunity', -1.95, -5.53, 'Meridiani Planum, 2004–2018'),
      land('Phoenix', 68.22, -125.75, 'Found water ice, 2008'),
      land('Curiosity', -4.59, 137.44, 'Gale crater, since Aug 2012'),
      land('InSight', 4.5, 135.62, 'Marsquakes, 2018–2022'),
      land('Perseverance', 18.44, 77.45, 'Jezero crater + Ingenuity helicopter, since Feb 2021'),
      land('Zhurong', 25.07, 109.93, 'China’s first Mars rover, 2021'),
      feat('Olympus Mons', 18.65, -133.8, 'Tallest volcano in the Solar System, ~22 km'),
      feat('Valles Marineris', -13.9, -59.2, 'Canyon system 4,000 km long, up to 7 km deep'),
      feat('Hellas Planitia', -42.4, 70.5, 'Impact basin, lowest point on Mars'),
      feat('Tharsis Montes', 1.5, -112.5, 'Line of three giant shield volcanoes'),
    ],
  },
  {
    id: 'phobos', name: 'Phobos', family: 'Moons of Mars', map: 'mars/phobos_simp_cyl', maxzoom: 5,
    layers: [L('VIKING', 'Viking mosaic')],
    facts: 'Mean radius 11 km · orbits Mars 3× a day and is slowly spiralling in',
    features: [feat('Stickney', 1, -49, '9 km crater, a third of Phobos’s width')],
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
    features: [feat('Rheasilvia', -75, -59, '505 km impact basin with a 22 km central peak')],
  },
  {
    id: 'io', name: 'Io', family: 'Moons of Jupiter', map: 'jupiter/io_simp_cyl', maxzoom: 6,
    layers: [L('SSI_VGR_color', 'Galileo + Voyager color'), L('SSI_color', 'Galileo color'), L('SSI_VGR_bw', 'Galileo + Voyager')],
    facts: 'Radius 1,822 km · the most volcanically active body known',
    features: [feat('Loki Patera', 13, 51, 'Lava lake 200 km across'), feat('Pele', -18.7, -104.5, 'Volcano with a 300 km plume'), feat('Prometheus', -1.5, -153.9, 'Long-lived volcanic plume')],
  },
  {
    id: 'europa', name: 'Europa', family: 'Moons of Jupiter', map: 'jupiter/europa_simp_cyl', maxzoom: 6,
    layers: [L('GALILEO_VOYAGER', 'Galileo + Voyager')],
    facts: 'Radius 1,561 km · ice shell over a global salt-water ocean',
    features: [feat('Pwyll', -25.2, -88.6, 'Young crater with bright rays'), feat('Conamara Chaos', 9.7, -86.4, 'Jumbled ice blocks')],
  },
  {
    id: 'ganymede', name: 'Ganymede', family: 'Moons of Jupiter', map: 'jupiter/ganymede_simp_cyl', maxzoom: 6,
    layers: [L('GALILEO_VOYAGER', 'Galileo + Voyager')],
    facts: 'Radius 2,634 km · largest moon in the Solar System, has its own magnetic field',
    features: [feat('Galileo Regio', 35, -145, 'Ancient dark terrain')],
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
    features: [land('Huygens', -10.57, 167.67, 'ESA probe landing, 14 Jan 2005'), feat('Kraken Mare', 68, -50, 'Largest methane sea'), feat('Shangri-La', -10, 165, 'Dark dune field')],
  },
  {
    id: 'enceladus', name: 'Enceladus', family: 'Moons of Saturn', map: 'saturn/enceladus_simp_cyl', maxzoom: 6,
    layers: [L('CASSINI', 'Cassini mosaic'), L('CASSINI_100m', 'Cassini 100 m')],
    facts: 'Radius 252 km · water geysers from the south-polar “tiger stripes”',
    features: [feat('Tiger stripes', -83, 135, 'Fractures venting the subsurface ocean')],
  },
  {
    id: 'mimas', name: 'Mimas', family: 'Moons of Saturn', map: 'saturn/mimas_simp_cyl', maxzoom: 5,
    layers: [L('CASSINI_MIMAS_MOSAIC', 'Cassini mosaic'), L('CASSINI_VOYAGER', 'Cassini + Voyager')],
    facts: 'Radius 198 km · the “Death Star” moon',
    features: [feat('Herschel', 1.4, -111.8, '139 km crater, a third of Mimas’s diameter')],
  },
  { id: 'tethys', name: 'Tethys', family: 'Moons of Saturn', map: 'saturn/tethys_simp_cyl', maxzoom: 5, layers: [L('CASSINI', 'Cassini mosaic')], facts: 'Radius 531 km · almost pure water ice', features: [feat('Odysseus', 32.8, -128.9, '445 km impact basin')] },
  { id: 'dione', name: 'Dione', family: 'Moons of Saturn', map: 'saturn/dione_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 561 km · bright ice cliffs on its trailing side', features: [] },
  { id: 'rhea', name: 'Rhea', family: 'Moons of Saturn', map: 'saturn/rhea_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 764 km · Saturn’s second-largest moon', features: [] },
  { id: 'iapetus', name: 'Iapetus', family: 'Moons of Saturn', map: 'saturn/iapetus_simp_cyl', maxzoom: 5, layers: [L('CASSINI_VOYAGER', 'Cassini + Voyager')], facts: 'Radius 735 km · one dark and one bright hemisphere, plus an equatorial ridge', features: [feat('Cassini Regio', 0, -90, 'Dark leading hemisphere')] },
  {
    id: 'pluto', name: 'Pluto', family: 'Kuiper belt', map: 'pluto/pluto_simp_cyl', maxzoom: 5,
    layers: [L('NEWHORIZONS_PLUTO_MOSAIC', 'New Horizons mosaic'), L('NEWHORIZONS_PLUTO_ClrSHADE', 'New Horizons color shaded')],
    facts: 'Dwarf planet, radius 1,188 km · nitrogen-ice glaciers · visited by New Horizons in 2015',
    features: [feat('Sputnik Planitia', 25, 175, 'Heart-shaped nitrogen-ice plain'), feat('Wright Mons', -21, 173, 'Possible ice volcano')],
  },
  { id: 'charon', name: 'Charon', family: 'Kuiper belt', map: 'pluto/charon_simp_cyl', maxzoom: 5, layers: [L('NEWHORIZONS_CHARON_MOSAIC', 'New Horizons mosaic'), L('NEWHORIZONS_CHARON_ClrSHADE', 'New Horizons color shaded')], facts: 'Radius 606 km · half Pluto’s size; the two orbit each other', features: [feat('Mordor Macula', 82, 0, 'Reddish north-polar cap')] },
];

export const bodyById = (id: string) => BODIES.find((b) => b.id === id);

/** Spherical mercator y (0..1 from north) → latitude. */
export const mercLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/** Lon/lat box of a web-mercator tile. */
export function tileBounds(z: number, x: number, y: number) {
  const n = 2 ** z;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: mercLat(y / n), south: mercLat((y + 1) / n) };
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
  const res = await fetch(wms, { signal });
  if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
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
