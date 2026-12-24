// Reference features for the Context group: grid lines, the special parallels (computed from the
// Earth's axial tilt for the selected date), prime meridian / 180°, tectonic plate boundaries,
// where the sun is overhead, and switches for the base map's own borders, names and roads.
import { SMALL_TEXT } from './util';
import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { BORDER_SOURCE_LAYER } from './borders';
import type { AtlasLine, BasemapDef, Ctx, DeckDef, LayerDef, RGBA } from './types';
import { esc, json } from './util';

const DAY = 86400_000;

/** Mean obliquity of the ecliptic (IAU 2006, degrees): ~23.436° in 2026, shrinking ~0.47″ a year. */
export function obliquity(d: Date) {
  const T = (d.getTime() / DAY + 2440587.5 - 2451545.0) / 36525;
  return 23.439279444 - 0.013010214 * T - 5.086e-8 * T * T;
}
const parallel = (lat: number): [number, number][] => Array.from({ length: 181 }, (_, i) => [-180 + i * 2, lat]);
const meridian = (lon: number): [number, number][] => Array.from({ length: 91 }, (_, i) => [lon, -90 + i * 2]);
const fmtLat = (v: number) => `${Math.abs(v).toFixed(v % 1 ? 2 : 0)}°${v > 0 ? 'N' : v < 0 ? 'S' : ''}`;
const fmtLon = (v: number) => `${Math.abs(v)}°${v > 0 && v < 180 ? 'E' : v < 0 ? 'W' : ''}`;

interface Line { path: [number, number][]; color: RGBA; width: number; name?: string }
interface Label { position: [number, number]; text: string; color: RGBA }

function lineLayers(id: string, lines: Line[], labels: Label[], size = 11) {
  return [
    new PathLayer<Line>({
      id, data: lines, getPath: (l) => l.path, getColor: (l) => l.color, getWidth: (l) => l.width,
      widthUnits: 'pixels', wrapLongitude: true, pickable: lines.some((l) => l.name),
    }),
    new TextLayer<Label>({
      id: `${id}-labels`, data: labels, getPosition: (l) => l.position, getText: (l) => l.text, getColor: (l) => l.color,
      getSize: size, getTextAnchor: 'start', getAlignmentBaseline: 'bottom', getPixelOffset: [4, -2],
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', characterSet: 'auto',
      outlineWidth: 3.5, outlineColor: [0, 0, 0, 180], fontSettings: SMALL_TEXT,
    }),
  ];
}
const asAtlas = (lines: Line[]): AtlasLine[] => lines.map((l) => ({ coords: l.path, color: l.color, width: l.width }));

// ---------------------------------------------------------------- grid
const GRID: RGBA = [160, 190, 230, 70];
function gridLines(): Line[] {
  const out: Line[] = [];
  for (let lat = -75; lat <= 75; lat += 15) out.push({ path: parallel(lat), color: GRID, width: 0.8 });
  for (let lon = -165; lon <= 180; lon += 15) out.push({ path: meridian(lon), color: GRID, width: 0.8 });
  return out;
}
const graticule: DeckDef<null> = {
  id: 'graticule', name: 'Latitude / longitude grid (15°)', group: 'Context', kind: 'deck',
  desc: 'Parallels and meridians every 15° — one hour of time zone per 15° of longitude.',
  source: { label: 'computed', url: 'https://en.wikipedia.org/wiki/Geographic_coordinate_system' },
  history: 'Fixed.',
  load: async () => null,
  render: () => {
    const labels: Label[] = [];
    for (let lat = -75; lat <= 75; lat += 15) if (lat) labels.push({ position: [2, lat], text: fmtLat(lat), color: [170, 195, 230, 200] });
    for (let lon = -165; lon <= 180; lon += 15) if (lon) labels.push({ position: [lon, 1], text: fmtLon(lon), color: [170, 195, 230, 200] });
    return lineLayers('graticule', gridLines(), labels, 10);
  },
  atlasLines: () => asAtlas(gridLines()),
};

// ---------------------------------------------------------------- special parallels
const EQUATOR: RGBA = [255, 214, 102, 210], TROPIC: RGBA = [255, 150, 90, 190], POLAR: RGBA = [120, 200, 255, 200];
function specialLines(d: Date): (Line & { label: string })[] {
  const e = obliquity(d), p = 90 - e;
  return [
    { path: parallel(0), color: EQUATOR, width: 1.6, label: 'Equator 0°' },
    { path: parallel(e), color: TROPIC, width: 1.2, label: `Tropic of Cancer ${e.toFixed(2)}°N` },
    { path: parallel(-e), color: TROPIC, width: 1.2, label: `Tropic of Capricorn ${e.toFixed(2)}°S` },
    { path: parallel(p), color: POLAR, width: 1.2, label: `Arctic Circle ${p.toFixed(2)}°N` },
    { path: parallel(-p), color: POLAR, width: 1.2, label: `Antarctic Circle ${p.toFixed(2)}°S` },
  ];
}
const specialParallels: DeckDef<null> = {
  id: 'parallels', name: 'Equator, tropics & polar circles', group: 'Context', kind: 'deck', defaultOn: true,
  desc: 'The equator, the tropics (where the sun can be directly overhead) and the polar circles (where it can stay up or down for 24 h). Positions follow the Earth’s axial tilt for the selected date.',
  source: { label: 'computed (IAU 2006 obliquity)', url: 'https://en.wikipedia.org/wiki/Circle_of_latitude' },
  legend: `<div class="chips"><span><i style="background:rgb(255,214,102)"></i>equator</span><span><i style="background:rgb(255,150,90)"></i>tropics</span><span><i style="background:rgb(120,200,255)"></i>polar circles</span></div>`,
  history: 'Any date (the tropics and polar circles drift by ~15 m a year).',
  load: async () => null,
  render: (_d, ctx) => {
    const lines = specialLines(ctx.now);
    const labels = lines.flatMap((l) => [-150, -30, 90].map((lon) => ({ position: [lon, l.path[0][1]] as [number, number], text: l.label, color: [l.color[0], l.color[1], l.color[2], 230] as RGBA })));
    return lineLayers('parallels', lines, labels);
  },
  atlasLines: (_d, ctx) => asAtlas(specialLines(ctx.now)),
};

// ---------------------------------------------------------------- prime meridian & 180°
const meridianLines = (): Line[] => [
  { path: meridian(0), color: [255, 255, 255, 160], width: 1.4 },
  { path: meridian(180), color: [255, 120, 200, 170], width: 1.4 },
];
const meridians: DeckDef<null> = {
  id: 'meridians', name: 'Prime meridian & 180° line', group: 'Context', kind: 'deck',
  desc: 'Longitude 0° through Greenwich, and longitude 180°, which the International Date Line mostly follows (the real line bends around island nations).',
  source: { label: 'computed', url: 'https://en.wikipedia.org/wiki/International_Date_Line' },
  history: 'Fixed.',
  load: async () => null,
  render: () => lineLayers('meridians', meridianLines(), [
    ...[-60, 0, 45].map((lat) => ({ position: [0, lat] as [number, number], text: 'Prime meridian 0°', color: [255, 255, 255, 220] as RGBA })),
    ...[-60, 0, 45].map((lat) => ({ position: [180, lat] as [number, number], text: '180° (≈ date line)', color: [255, 150, 210, 230] as RGBA })),
  ]),
  atlasLines: () => asAtlas(meridianLines()),
};

// ---------------------------------------------------------------- tectonic plates (PB2002)
const PLATES: Record<string, string> = {
  AF: 'Africa', AN: 'Antarctica', AR: 'Arabia', AU: 'Australia', CA: 'Caribbean', CO: 'Cocos', EU: 'Eurasia', IN: 'India',
  JF: 'Juan de Fuca', NA: 'North America', NZ: 'Nazca', PA: 'Pacific', PH: 'Philippine Sea', SA: 'South America',
  SC: 'Scotia', SO: 'Somalia', SU: 'Sunda', YA: 'Yangtze', AM: 'Amur', OK: 'Okhotsk', RI: 'Rivera', CL: 'Caroline',
};
interface Plate { path: [number, number][]; name: string; a: string; b: string; subduction: boolean }
const SUBDUCTION: RGBA = [255, 90, 70, 220], OTHER_BOUNDARY: RGBA = [255, 170, 80, 170];
const plates: DeckDef<Plate[]> = {
  id: 'plates', name: 'Tectonic plate boundaries', group: 'Context', kind: 'deck',
  desc: 'Boundaries between the 52 plates of the PB2002 model. Red = subduction zones (one plate diving under another), orange = ridges and transform faults. Most volcanoes and large quakes sit on these lines.',
  source: { label: 'PB2002, Peter Bird (2003); GeoJSON by Hugo Ahlenius, Nordpil (ODC-BY)', url: 'https://github.com/fraxen/tectonicplates' },
  legend: `<div class="chips"><span><i style="background:rgb(255,90,70)"></i>subduction</span><span><i style="background:rgb(255,170,80)"></i>ridge / transform</span></div>`,
  history: 'Fixed (model published 2003).',
  load: async () => {
    const j = await json('/api/plates');
    return j.features.map((f: any) => ({
      path: f.geometry.coordinates, name: f.properties.Name, a: f.properties.PlateA, b: f.properties.PlateB,
      subduction: f.properties.Type === 'subduction',
    }));
  },
  count: (d) => `${d.length} segments`,
  render: (d) => new PathLayer<Plate>({
    id: 'plates', data: d, pickable: true, getPath: (p) => p.path,
    getColor: (p) => (p.subduction ? SUBDUCTION : OTHER_BOUNDARY), getWidth: (p) => (p.subduction ? 2 : 1.4),
    widthUnits: 'pixels', wrapLongitude: true,
  }),
  tooltip: (p: Plate) => `<b>${esc(PLATES[p.a] ?? p.a)} / ${esc(PLATES[p.b] ?? p.b)} plates</b><br>${p.subduction ? 'Subduction zone' : 'Ridge or transform boundary'}<br><span class="dim">PB2002 segment ${esc(p.name)}</span>`,
  atlasLines: (d) => d.map((p) => ({ coords: p.path, color: p.subduction ? SUBDUCTION : OTHER_BOUNDARY, width: p.subduction ? 1.6 : 1 })),
};

// ---------------------------------------------------------------- subsolar point
function subsolarPoint(d: Date): [number, number] {
  // Same approximation the day/night layer uses (NOAA low-precision solar position).
  const rad = Math.PI / 180;
  const n = d.getTime() / DAY + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360, g = (357.528 + 0.9856003 * n) * rad;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, eps = (23.439 - 0.0000004 * n) * rad;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  let lon = (ra / rad - (280.46061837 + 360.98564736629 * n)) % 360;
  if (lon < -180) lon += 360; if (lon > 180) lon -= 360;
  return [lon, dec / rad];
}
const subsolar: DeckDef<null> = {
  id: 'subsolar', name: 'Sun overhead (subsolar point)', group: 'Context', kind: 'deck',
  desc: 'The spot where the sun is directly overhead right now (or at the selected time). It moves west ~15° per hour and between the tropics over the year.',
  source: { label: 'computed', url: 'https://en.wikipedia.org/wiki/Subsolar_point' },
  history: 'Any time.',
  tickMs: 60_000,
  load: async () => null,
  render: (_d, ctx: Ctx) => {
    const p = subsolarPoint(ctx.now);
    return [
      new ScatterplotLayer({ id: 'subsolar', data: [{ p }], getPosition: (x: any) => x.p, getRadius: 9, radiusUnits: 'pixels', getFillColor: [255, 214, 80, 255], stroked: true, getLineColor: [255, 255, 255, 220], lineWidthMinPixels: 2, pickable: true }),
      new TextLayer({ id: 'subsolar-label', data: [{ p }], getPosition: (x: any) => x.p, getText: () => `Sun overhead ${fmtLat(Math.round(p[1] * 10) / 10)}`, getSize: 11, getColor: [255, 225, 140, 240], getPixelOffset: [12, 0], getTextAnchor: 'start', getAlignmentBaseline: 'center', fontFamily: 'system-ui, sans-serif', outlineWidth: 3.5, outlineColor: [0, 0, 0, 200], fontSettings: SMALL_TEXT }),
    ];
  },
  tooltip: () => 'Sun directly overhead',
  atlas: function* (_d, ctx) { const p = subsolarPoint(ctx.now); yield { lon: p[0], lat: p[1], color: [255, 214, 80, 255], size: 9 }; },
};

// ---------------------------------------------------------------- base map parts
const basemap: BasemapDef[] = [
  {
    id: 'bm-borders', name: 'Country & state borders', group: 'Context', kind: 'basemap', defaultOn: true,
    desc: 'Country borders, plus state and province borders as you zoom in (from zoom 2–3, where the map has them), drawn above the data layers. County lines appear close up. Globe and Flat only.', sourceLayers: [BORDER_SOURCE_LAYER],
    source: { label: 'CARTO / OpenStreetMap', url: 'https://carto.com/basemaps' }, history: 'Current.',
  },
  {
    id: 'bm-labels', name: 'Place & sea names', group: 'Context', kind: 'basemap', defaultOn: true,
    desc: 'Names of countries, cities, seas and lakes from the base map. Turn off for a cleaner view of data layers.', types: ['symbol'],
    source: { label: 'CARTO / OpenStreetMap', url: 'https://carto.com/basemaps' }, history: 'Current.',
  },
  {
    id: 'bm-roads', name: 'Roads', group: 'Context', kind: 'basemap', defaultOn: true,
    desc: 'Road network from the base map (visible when zoomed in).', sourceLayers: ['roads'], types: ['line'],
    source: { label: 'CARTO / OpenStreetMap', url: 'https://carto.com/basemaps' }, history: 'Current.',
  },
];

export const REFERENCE_LAYERS: LayerDef[] = [graticule, specialParallels, meridians, plates, subsolar, ...basemap];
