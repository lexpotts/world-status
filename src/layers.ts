import { IconLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import * as sat from 'satellite.js';
import type { AtlasLine, AtlasPoint, Ctx, DeckDef, FieldDef, FieldGrid, LayerDef, RasterDef, RGBA, WindDef } from './types';
import { WIND_STOPS } from './wind';
import { EXTRA_LAYERS } from './earth-extra';
import { FEED_LAYERS } from './feeds';
import { flightLines } from './flight';
import { shipTrail, TRAIL_COLOR } from './ship-trail';
import { REFERENCE_LAYERS } from './reference';
import { LIGHTNING_LAYERS } from './lightning';
import { MAGNETIC_LAYERS } from './magnetosphere';
import { MARINE_LAYERS } from './marine';
import { subsolar } from './solar';
import { esc, fmt, gibs, gibsDaily, GIBS_SRC, json, legendRamp, paletteLegend, ramp } from './util';
import { aisTypeLabel, flagFromMmsi } from '../shared/ais.mjs';
export { esc, fmt, json };


// ============================================================== icons
function svgAtlas(path: string) {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><path fill="white" d="${path}"/></svg>`,
  );
}
const PLANE = svgAtlas('M32 3c2.2 0 3.6 2.6 3.6 6v14.5L60 37v5.5l-24.4-7.2v13.5l7.4 5.6V59L32 56l-11 3v-4.6l7.4-5.6V35.3L4 42.5V37l24.4-13.5V9c0-3.4 1.4-6 3.6-6z');
const ARROW = svgAtlas('M32 4 54 60 32 47 10 60z');
const ICON_MAP = { i: { x: 0, y: 0, width: 64, height: 64, mask: true } };

// ============================================================== colors
const ALT_RAMP: [number, RGBA][] = [
  [0, [120, 220, 120, 255]],
  [3000, [80, 200, 230, 255]],
  [7000, [120, 140, 255, 255]],
  [11000, [220, 120, 255, 255]],
  [13000, [255, 120, 200, 255]],
];

// ============================================================== aircraft
type Plane = [string, string, string, number, number, number | null, boolean, number | null, number | null, number | null, string | null];
/** The three transponder codes that mean trouble. Also set by mistake now and then. */
export const DISTRESS: Record<string, string> = { 7500: 'unlawful interference', 7600: 'lost radio contact', 7700: 'emergency' };
const distress = (p: Plane) => !p[6] && !!p[10] && p[10] in DISTRESS;
const aircraft: DeckDef<{ time: number; rows: Plane[] }> = {
  id: 'aircraft', name: 'Aircraft (ADS-B)', group: 'Movement', kind: 'deck', defaultOn: true,
  desc: 'Live transponder positions of aircraft worldwide. New snapshot every 15 min anonymously, every 90 s with an OpenSky API client (daily credit limits).',
  source: { label: 'OpenSky Network', url: 'https://opensky-network.org' },
  legend: legendRamp(ALT_RAMP.map(([, c]) => `rgb(${c.slice(0, 3)})`), ['ground', '10k ft', '23k', '36k', '43k ft']) + '<div class="chips"><span><i style="background:#ff2828"></i>emergency code</span></div>',
  refreshMs: 30_000,
  history: 'Past times come from the relay archive: one snapshot per hour while it runs, kept 7 days.',
  load: (ctx) => json(`/api/aircraft${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d) => `${fmt(d.rows.length)} aircraft`,
  render: (d, ctx) => {
    const p = ctx.selection?.layer === 'aircraft' ? d.rows.find((x: Plane) => x[0] === ctx.selection!.id) : null, lines = p ? flightLines(p[0], [p[3], p[4]]) : [];
    return [...(lines.length ? [new PathLayer<(typeof lines)[number]>({ id: 'aircraft:route', data: lines, getPath: (l) => l.path, getColor: (l) => (l.flown ? [255, 255, 255, 210] : [255, 255, 255, 90]), getWidth: 2, widthUnits: 'pixels' })] : []),
    new IconLayer<Plane>({
      id: 'aircraft', data: d.rows, pickable: true,
      iconAtlas: PLANE, iconMapping: ICON_MAP, getIcon: () => 'i',
      getPosition: (p) => [p[3], p[4]],
      getAngle: (p) => -(p[8] ?? 0),
      getSize: (p) => (ctx.selection?.id === p[0] ? 26 : distress(p) ? 22 : 12),
      sizeMinPixels: 6,
      getColor: (p) => (distress(p) ? [255, 40, 40, 255] : p[6] ? [150, 150, 150, 200] : ramp(ALT_RAMP, p[5] ?? 0)),
      updateTriggers: { getSize: ctx.selection?.id },
      onClick: ({ object }) => ctx.select('aircraft', object?.[0] ?? null),
    })];
  },
  atlasLines: (d, ctx) => { const p = ctx.selection?.layer === 'aircraft' ? d.rows.find((x: Plane) => x[0] === ctx.selection!.id) : null; return p ? flightLines(p[0], [p[3], p[4]]).map((l): AtlasLine => ({ coords: l.path, color: [255, 255, 255, l.flown ? 210 : 90], width: 1.5 })) : []; },
  atlas: function* (d) {
    for (const p of d.rows) yield { lon: p[3], lat: p[4], color: p[6] ? [150, 150, 150, 200] : ramp(ALT_RAMP, p[5] ?? 0), size: 1.6 };
  },
};

// ============================================================== ships
type Ship = [number, number, number, number | null, number | null, number | null, string, number, number | null];
function shipColor(type: number | null): RGBA {
  if (type == null) return [170, 180, 190, 230];
  if (type >= 70 && type < 80) return [80, 200, 120, 240]; // cargo
  if (type >= 80 && type < 90) return [230, 90, 90, 240]; // tanker
  if (type >= 60 && type < 70) return [80, 150, 255, 240]; // passenger
  if (type === 30) return [255, 200, 60, 240]; // fishing
  if (type === 36 || type === 37) return [220, 120, 255, 240]; // sail / pleasure
  if (type >= 31 && type <= 59) return [60, 220, 220, 240]; // tug, pilot, SAR, etc.
  return [170, 180, 190, 230];
}
const SHIP_TYPES: [string, number | null][] = [['Cargo', 75], ['Tanker', 85], ['Passenger', 65], ['Fishing', 30], ['Pleasure', 37], ['Service', 52], ['Unknown', null]];
const ships: DeckDef<{ rows: Ship[] }> = {
  id: 'ships', name: 'Ships (AIS)', group: 'Movement', kind: 'deck',
  desc: 'Vessel transponders streamed from terrestrial AIS receivers. Coverage is coastal; builds up over the first minutes.',
  source: { label: 'aisstream.io', url: 'https://aisstream.io' },
  legend: `<div class="chips">${SHIP_TYPES.map(([n, t]) => `<span><i style="background:rgb(${shipColor(t).slice(0, 3)})"></i>${n}</span>`).join('')}<span>dot = direction not known</span></div>`,
  refreshMs: 15_000,
  history: 'Past times come from the relay archive: every 30 min while AIS is connected, kept 7 days.',
  load: (ctx) => json(`/api/ships${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d) => `${fmt(d.rows.length)} vessels`,
  render: (d, ctx) => [
    new PathLayer<[number, number][]>({ id: 'ships:trail', data: ctx.selection?.layer === 'ships' ? shipTrail(ctx.selection.id) : [], getPath: (p) => p, getColor: TRAIL_COLOR, getWidth: 2, widthUnits: 'pixels' }),
    // Direction not known: a dot rather than an arrow that would claim one.
    new ScatterplotLayer<Ship>({
      id: 'ships:still', data: d.rows.filter((s) => s[5] == null), pickable: true, radiusUnits: 'pixels', getPosition: (s) => [s[1], s[2]],
      getRadius: (s) => (ctx.selection?.id === s[0] ? 7 : 2.2), getFillColor: (s) => shipColor(s[8]), updateTriggers: { getRadius: ctx.selection?.id }, onClick: ({ object }) => ctx.select('ships', object?.[0] ?? null),
    }),
    new IconLayer<Ship>({
      id: 'ships', data: d.rows.filter((s) => s[5] != null), pickable: true,
      iconAtlas: ARROW, iconMapping: ICON_MAP, getIcon: () => 'i',
      getPosition: (s) => [s[1], s[2]],
      getAngle: (s) => -(s[5] ?? 0),
      getSize: (s) => (ctx.selection?.id === s[0] ? 22 : (s[3] ?? 0) > 0.5 ? 10 : 6),
      sizeMinPixels: 4,
      getColor: (s) => shipColor(s[8]),
      updateTriggers: { getSize: ctx.selection?.id },
      onClick: ({ object }) => ctx.select('ships', object?.[0] ?? null),
    }),
  ],
  atlasLines: (_d, ctx) => (ctx.selection?.layer === 'ships' ? shipTrail(ctx.selection.id) : []).map((coords): AtlasLine => ({ coords, color: TRAIL_COLOR, width: 1.5 })),
  atlas: function* (d) {
    for (const s of d.rows) yield { lon: s[1], lat: s[2], color: shipColor(s[8]), size: 1.4 };
  },
};

// ============================================================== satellites
interface SatSet { group: string; color: RGBA; recs: { name: string; rec: sat.SatRec; norad: string }[] }
interface SatPos { i: number; lon: number; lat: number; alt: number }
const satCache = new WeakMap<SatSet, { t: number; pos: SatPos[] }>();
function satPositions(set: SatSet, now: Date): SatPos[] {
  const t = Math.floor(now.getTime() / 1000);
  const hit = satCache.get(set);
  if (hit && hit.t === t) return hit.pos;
  const gmst = sat.gstime(now);
  const pos: SatPos[] = [];
  set.recs.forEach(({ rec }, i) => {
    const pv = sat.propagate(rec, now);
    if (!pv || typeof pv.position !== 'object') return;
    const g = sat.eciToGeodetic(pv.position, gmst);
    if (!Number.isFinite(g.height)) return;
    pos.push({ i, lon: sat.degreesLong(g.longitude), lat: sat.degreesLat(g.latitude), alt: g.height });
  });
  satCache.set(set, { t, pos });
  return pos;
}
/** Positions from `from` to `to` minutes relative to `now` (negative = the past). */
function groundTrack(rec: sat.SatRec, now: Date, from: number, to: number, step = 0.5) {
  const pts: [number, number, number][] = [];
  for (let m = from; m <= to; m += step) {
    const d = new Date(now.getTime() + m * 60_000);
    const pv = sat.propagate(rec, d);
    if (!pv || typeof pv.position !== 'object') continue;
    const g = sat.eciToGeodetic(pv.position, sat.gstime(d));
    pts.push([sat.degreesLong(g.longitude), sat.degreesLat(g.latitude), g.height * 1000]);
  }
  return pts;
}
function satLayer(group: string, name: string, color: RGBA, desc: string, size: number, defaultOn = false): DeckDef<SatSet> {
  const id = `sat-${group}`;
  return {
    id, name, group: 'Space', kind: 'deck', defaultOn, desc,
    source: { label: 'CelesTrak (SGP4 via satellite.js)', url: 'https://celestrak.org' },
    legend: `<div class="chips"><span><i style="background:rgb(${color.slice(0, 3)})"></i>satellite</span><span><i style="background:#5adcff"></i>past 50 min</span><span><i style="background:#fff"></i>next 100 min (click one)</span></div>`,
    refreshMs: 2 * 3600_000,
    tickMs: 1000,
    timeAware: true,
    history: ['stations', 'visual', 'gps-ops'].includes(group)
      ? 'Last 2 weeks from current orbits; older dates use orbital elements the relay archives daily (kept forever).'
      : 'Last 2 weeks, computed from current orbits (this group is too large to archive).',
    load: async (ctx) => {
      const d = await json<{ sats: [string, string, string][]; unavailable?: string }>(`/api/satellites?group=${group}${ctx.time ? `&time=${ctx.time.toISOString()}` : ''}`);
      if (d.unavailable) return d as any;
      const recs = [];
      for (const [n, l1, l2] of d.sats) {
        try { recs.push({ name: n, rec: sat.twoline2satrec(l1, l2), norad: l2.slice(2, 7).trim() }); } catch { /* skip bad TLE */ }
      }
      return { group, color, recs };
    },
    count: (d) => `${fmt(d.recs.length)} objects`,
    render: (d, ctx) => {
      const pos = satPositions(d, ctx.now);
      const layers: any[] = [
        new ScatterplotLayer<SatPos>({
          id, data: pos, pickable: true,
          getPosition: (p) => [p.lon, p.lat, p.alt * 1000],
          getRadius: size, radiusUnits: 'pixels',
          getFillColor: color,
          updateTriggers: { getPosition: ctx.now.getTime() },
          onClick: ({ object }) => ctx.select(id, object ? d.recs[object.i].norad : null),
        }),
      ];
      const sel = ctx.selection?.layer === id ? d.recs.find((r) => r.norad === ctx.selection!.id) : null;
      if (sel) {
        // Where it has been (last 50 min, cyan) and where it is going (next 100 min, white).
        layers.push(new PathLayer({
          id: `${id}-track`,
          data: [
            { path: groundTrack(sel.rec, ctx.now, -50, 0), color: [90, 220, 255, 170] },
            { path: groundTrack(sel.rec, ctx.now, 0, 100), color: [255, 255, 255, 190] },
          ],
          getPath: (x: any) => x.path, getColor: (x: any) => x.color, getWidth: 1.5,
          widthUnits: 'pixels', wrapLongitude: true,
          updateTriggers: { getPath: Math.floor(ctx.now.getTime() / 5000) },
        }));
        const p = pos.find((q) => d.recs[q.i] === sel);
        if (p) layers.push(new ScatterplotLayer({
          id: `${id}-sel`, data: [p], getPosition: (q: SatPos) => [q.lon, q.lat, q.alt * 1000],
          getRadius: 7, radiusUnits: 'pixels', stroked: true, filled: false,
          getLineColor: [255, 255, 255, 255], lineWidthMinPixels: 2,
          updateTriggers: { getPosition: ctx.now.getTime() },
        }));
      }
      return layers;
    },
    atlas: function* (d, ctx) {
      for (const p of satPositions(d, ctx.now)) yield { lon: p.lon, lat: p.lat, color, size: size * 0.8 };
    },
  };
}

// Short trailing paths behind every satellite in the enabled satellite layers.
const TRAIL_GROUPS = ['stations', 'visual', 'gps-ops', 'starlink', 'active'];
const trailCache = new Map<string, { t: number; paths: { path: [number, number, number][]; color: RGBA }[] }>();
const satTrails: DeckDef<null> = {
  id: 'sat-trails', name: 'Satellite orbit trails', group: 'Space', kind: 'deck',
  desc: 'Draws the last 10 minutes of path behind every satellite in the satellite layers you have on (layers up to 3,000 objects).',
  source: { label: 'CelesTrak (SGP4 via satellite.js)', url: 'https://celestrak.org' },
  history: 'Follows the satellite layers.',
  tickMs: 5000,
  load: async () => null,
  render: (_d, ctx) => {
    const t = Math.floor(ctx.now.getTime() / 5000);
    const paths: { path: [number, number, number][]; color: RGBA }[] = [];
    for (const g of TRAIL_GROUPS) {
      const set = ctx.layerData(`sat-${g}`) as SatSet | undefined;
      if (!set || set.recs.length > 3000) continue;
      let hit = trailCache.get(g);
      if (!hit || hit.t !== t) {
        hit = { t, paths: set.recs.map((r) => ({ path: groundTrack(r.rec, ctx.now, -10, 0, 1), color: [set.color[0], set.color[1], set.color[2], 80] as RGBA })) };
        trailCache.set(g, hit);
      }
      paths.push(...hit.paths);
    }
    return new PathLayer({
      id: 'sat-trails', data: paths, getPath: (x) => x.path, getColor: (x) => x.color,
      getWidth: 1, widthUnits: 'pixels', wrapLongitude: true,
      updateTriggers: { getPath: t },
    });
  },
};

// ============================================================== fires
type Fire = [number, number, number, number, string, string, string];
const FIRE_RAMP: [number, RGBA][] = [[0, [255, 210, 80, 170]], [20, [255, 140, 30, 210]], [100, [255, 50, 20, 240]], [500, [255, 0, 90, 255]]];
const fires: DeckDef<{ rows: Fire[] }> = {
  id: 'fires', name: 'Active fires', group: 'Hazards', kind: 'deck', defaultOn: true,
  desc: 'Thermal hotspots detected by VIIRS on NOAA-20 (live: last 24 h), sized and colored by fire radiative power.',
  source: { label: 'NASA FIRMS', url: 'https://firms.modaps.eosdis.nasa.gov' },
  legend: legendRamp(FIRE_RAMP.map(([, c]) => `rgb(${c.slice(0, 3)})`), ['low', '20 MW', '100 MW', '500+ MW']),
  refreshMs: 30 * 60_000,
  history: 'Past: that UTC day. Last 7 days free; older needs FIRMS_MAP_KEY.',
  load: (ctx) => json(ctx.time ? `/api/fires?date=${ctx.date}` : '/api/fires?source=viirs'),
  count: (d: any) => `${fmt(d.rows.length)} hotspots`,
  render: (d) =>
    new ScatterplotLayer<Fire>({
      id: 'fires', data: d.rows, pickable: true,
      getPosition: (f) => [f[0], f[1]],
      getRadius: (f) => 1.2 + Math.min(6, Math.sqrt(f[2]) / 3), radiusUnits: 'pixels',
      getFillColor: (f) => ramp(FIRE_RAMP, f[2]),
    }),
  atlas: function* (d) {
    for (const f of d.rows) yield { lon: f[0], lat: f[1], color: ramp(FIRE_RAMP, f[2]), size: 1.2 };
  },
};

// ============================================================== earthquakes
interface Quake { id: string; lon: number; lat: number; depth: number; mag: number; place: string; time: number; url: string; tsunami: number }
const quakeColor = (q: Quake, now: number): RGBA => {
  const h = (now - q.time) / 3600_000;
  return h < 1 ? [255, 40, 40, 255] : h < 24 ? [255, 130, 40, 230] : [255, 220, 90, 150];
};
const quakes: DeckDef<Quake[]> = {
  id: 'quakes', name: 'Earthquakes M2.5+', group: 'Hazards', kind: 'deck', defaultOn: true,
  desc: 'Global seismic events of magnitude 2.5 and up in the 7 days up to the selected time.',
  history: 'Full catalog history (decades).',
  source: { label: 'USGS', url: 'https://earthquake.usgs.gov/earthquakes/feed/' },
  legend: `<div class="chips"><span><i style="background:#ff2828"></i>&lt;1 h</span><span><i style="background:#ff8228"></i>&lt;24 h</span><span><i style="background:#ffdc5a"></i>&lt;7 d</span><span>size = magnitude</span></div>`,
  refreshMs: 5 * 60_000,
  load: async (ctx) => {
    const url = ctx.time
      ? `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=2.5&limit=20000` +
        `&starttime=${new Date(ctx.time.getTime() - 7 * 86400_000).toISOString()}&endtime=${ctx.time.toISOString()}`
      : 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
    const d = await json(url);
    return d.features.map((f: any) => ({
      id: f.id, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], depth: f.geometry.coordinates[2],
      mag: f.properties.mag, place: f.properties.place, time: f.properties.time, url: f.properties.url, tsunami: f.properties.tsunami,
    }));
  },
  count: (d) => `${fmt(d.length)} events`,
  render: (d, ctx) =>
    new ScatterplotLayer<Quake>({
      id: 'quakes', data: d, pickable: true, stroked: true,
      getPosition: (q) => [q.lon, q.lat],
      getRadius: (q) => 2 + Math.max(0, q.mag - 2.5) ** 1.6 * 2.2, radiusUnits: 'pixels',
      getFillColor: (q) => { const c = quakeColor(q, ctx.now.getTime()); return [c[0], c[1], c[2], 90]; },
      getLineColor: (q) => quakeColor(q, ctx.now.getTime()), lineWidthMinPixels: 1.2,
      updateTriggers: { getFillColor: Math.floor(ctx.now.getTime() / 60_000), getLineColor: Math.floor(ctx.now.getTime() / 60_000) },
      onClick: ({ object }) => object && window.open(object.url, '_blank', 'noopener'),
    }),
  atlas: function* (d, ctx) {
    for (const q of d) yield { lon: q.lon, lat: q.lat, color: quakeColor(q, ctx.now.getTime()), size: 1 + Math.max(0, q.mag - 2.5) * 1.5 };
  },
};

// ============================================================== EONET natural events
const EONET_COLORS: Record<string, RGBA> = {
  severeStorms: [120, 200, 255, 255], volcanoes: [255, 80, 40, 255], wildfires: [255, 160, 40, 220],
  seaLakeIce: [200, 240, 255, 255], floods: [60, 120, 255, 255], dustHaze: [210, 180, 120, 255],
  drought: [200, 140, 60, 255], landslides: [160, 110, 80, 255], snow: [240, 240, 255, 255],
  tempExtremes: [255, 60, 160, 255], manmade: [200, 200, 200, 255], waterColor: [60, 220, 180, 255],
  earthquakes: [255, 220, 90, 255],
};
interface EoEvent { id: string; title: string; cat: string; catTitle: string; lon: number; lat: number; date: string; path: [number, number][]; link: string }
const events: DeckDef<EoEvent[]> = {
  id: 'eonet', name: 'Natural events (storms, volcanoes, ice…)', group: 'Hazards', kind: 'deck', defaultOn: true,
  desc: 'Curated events from NASA EONET active in the 30 days up to the selected time. Storm tracks drawn as lines.',
  history: 'Full history (2000s onward), positions as of the selected time.',
  source: { label: 'NASA EONET', url: 'https://eonet.gsfc.nasa.gov' },
  legend: `<div class="chips">${['severeStorms', 'volcanoes', 'wildfires', 'seaLakeIce', 'floods', 'dustHaze'].map((k) => `<span><i style="background:rgb(${EONET_COLORS[k].slice(0, 3)})"></i>${k.replace(/([A-Z])/g, ' $1').toLowerCase()}</span>`).join('')}</div>`,
  refreshMs: 30 * 60_000,
  load: async (ctx) => {
    const T = ctx.time?.getTime();
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    const d = await json(T
      ? `https://eonet.gsfc.nasa.gov/api/v3/events?status=all&start=${day(T - 30 * 86400_000)}&end=${day(T)}`
      : 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30');
    const out: EoEvent[] = [];
    for (const e of d.events) {
      // In the past, show each event as it was at the selected time.
      if (T && e.closed && Date.parse(e.closed) < T - 86400_000) continue;
      const geoms = T ? e.geometry.filter((g: any) => Date.parse(g.date) <= T) : e.geometry;
      if (!geoms.length) continue;
      e.geometry = geoms;
      const pts: [number, number][] = [];
      for (const g of e.geometry) {
        if (g.type === 'Point') pts.push(g.coordinates);
        else if (g.type === 'Polygon') {
          const ring = g.coordinates[0];
          pts.push([ring.reduce((s: number, c: number[]) => s + c[0], 0) / ring.length, ring.reduce((s: number, c: number[]) => s + c[1], 0) / ring.length]);
        }
      }
      if (!pts.length) continue;
      const last = pts[pts.length - 1];
      out.push({
        id: e.id, title: e.title, cat: e.categories[0]?.id, catTitle: e.categories[0]?.title,
        lon: last[0], lat: last[1], date: e.geometry[e.geometry.length - 1].date, path: pts,
        link: e.sources?.[0]?.url || e.link,
      });
    }
    return out;
  },
  count: (d) => `${fmt(d.length)} events`,
  render: (d) => [
    new PathLayer<EoEvent>({
      id: 'eonet-tracks', data: d.filter((e) => e.path.length > 1),
      getPath: (e) => e.path, getColor: (e) => { const c = EONET_COLORS[e.cat] || [255, 255, 255, 255]; return [c[0], c[1], c[2], 160]; },
      getWidth: 2, widthUnits: 'pixels', wrapLongitude: true,
    }),
    new ScatterplotLayer<EoEvent>({
      id: 'eonet', data: d, pickable: true, stroked: true,
      getPosition: (e) => [e.lon, e.lat],
      getRadius: (e) => (e.cat === 'wildfires' ? 4 : 7), radiusUnits: 'pixels',
      getFillColor: [10, 14, 22, 200],
      getLineColor: (e) => EONET_COLORS[e.cat] || [255, 255, 255, 255], lineWidthMinPixels: 2.5,
      onClick: ({ object }) => object && window.open(object.link, '_blank', 'noopener'),
    }),
  ],
  atlas: function* (d) {
    for (const e of d) yield { lon: e.lon, lat: e.lat, color: EONET_COLORS[e.cat] || [255, 255, 255, 255], size: 3.5 };
  },
};

// ============================================================== day / night
export { subsolar };
export function antisolar(d: Date): [number, number] {
  const { lat, lon } = subsolar(d);
  return [lon > 0 ? lon - 180 : lon + 180, -lat];
}
/** Middle of the night side at the selected time. Live, it moves in 10-minute steps (~2.5°). */
export function nightCenter(time: Date | null, now = Date.now()): [number, number] {
  return antisolar(time ?? new Date(Math.floor(now / 600_000) * 600_000));
}
/**
 * Sun elevation (degrees) on a 1° grid. Drawn as an image (like the temperature field) rather than
 * a polygon: a hemisphere-sized polygon gets split into a few huge flat triangles that cut through
 * the curved globe, so the terminator came out straight and parts sank under the surface and flickered.
 * An image is draped on the globe properly and gives smooth twilight bands.
 */
export function sunElevationGrid(d: Date): FieldGrid {
  const { lat: dec, lon: slon } = subsolar(d);
  const r = Math.PI / 180;
  const nx = 360, ny = 181;
  const values = new Float32Array(nx * ny);
  const sd = Math.sin(dec * r), cd = Math.cos(dec * r);
  for (let y = 0; y < ny; y++) {
    const lat = (90 - y) * r, sl = Math.sin(lat), cl = Math.cos(lat);
    for (let x = 0; x < nx; x++) {
      const lon = (-180 + x) * r;
      values[y * nx + x] = Math.asin(Math.max(-1, Math.min(1, sl * sd + cl * cd * Math.cos(lon - slon * r)))) / r;
    }
  }
  return { nx, ny, lo1: -180, la1: 90, dx: 1, dy: 1, values };
}
// Darkness by sun elevation: day → civil (0 to -6°) → nautical (-12°) → astronomical twilight (-18°) → night.
const NIGHT_STOPS: [number, RGBA][] = [
  [-18, [0, 2, 12, 165]], [-12, [0, 2, 14, 140]], [-6, [0, 3, 18, 100]], [-0.8, [0, 4, 20, 45]], [0.5, [0, 4, 20, 0]], [90, [0, 4, 20, 0]],
];
const daynight: FieldDef = {
  id: 'daynight', name: 'Day / night & twilight', group: 'Context', kind: 'field', defaultOn: true,
  desc: 'Where the sun is up, with civil, nautical and astronomical twilight bands. Computed locally from the solar position.',
  source: { label: 'computed', url: 'https://en.wikipedia.org/wiki/Twilight' },
  legend: legendRamp(['rgba(0,4,20,0)', 'rgba(0,4,20,.2)', 'rgba(0,3,18,.4)', 'rgba(0,2,14,.55)', 'rgba(0,2,12,.65)'], ['day', 'civil', 'nautical', '', 'night']),
  history: 'Any time.',
  stops: NIGHT_STOPS, opacity: 1, refreshMs: 60_000,
  load: async (ctx) => sunElevationGrid(ctx.now),
};

// ============================================================== rasters

/** Name of the US radar picture for a moment: every 5 minutes, ready a few minutes later; the finer kind starts in 2013. */
export function usRadar(time: Date | null, now: number): string {
  const t = new Date(Math.floor(Math.min(time?.getTime() ?? Infinity, now - 6 * 60_000) / 300_000) * 300_000);
  return `${t.getUTCFullYear() < 2013 ? 'N0R' : 'N0Q'}-${t.toISOString().slice(0, 16).replace(/\D/g, '')}`;
}
const rasters: RasterDef[] = [
  {
    id: 'radar', name: 'Precipitation radar (live)', group: 'Weather', kind: 'raster', defaultOn: true,
    legend: paletteLegend('rainviewer'),
    desc: 'Latest composite of national weather radars (≈10 min old). Only where ground radar exists.',
    source: { label: 'RainViewer', url: 'https://www.rainviewer.com/api.html' },
    maxzoom: 7, opacity: 0.75, refreshMs: 10 * 60_000,
    historyLimitMs: 2 * 3600_000, history: 'Only the last 2 hours (10-minute frames).',
    tiles: async (ctx) => {
      const d = await json('https://api.rainviewer.com/public/weather-maps.json');
      const frames: { time: number; path: string }[] = d.radar.past;
      const t = (ctx.time ?? new Date()).getTime() / 1000;
      const f = frames.reduce((best, x) => (Math.abs(x.time - t) < Math.abs(best.time - t) ? x : best), frames[frames.length - 1]);
      return [`${d.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`];
    },
  },
  {
    id: 'radar-us', name: 'Rain radar (US, since 1995)', group: 'Weather', kind: 'raster',
    legend: legendRamp(['rgb(75,100,161)', 'rgb(77,125,178)', 'rgb(75,214,144)', 'rgb(13,158,17)', 'rgb(70,125,8)', 'rgb(255,187,0)', 'rgb(227,0,0)', 'rgb(255,245,255)', 'rgb(234,43,236)'], ['light', 'moderate', 'heavy', 'hail']),
    desc: 'All US weather radars in one picture, about 1 km sharp, every 5 minutes. Pick any date since 1995 to see a storm again, such as Hurricane Katrina on 29 August 2005. Lower 48 states only.',
    source: { label: 'Iowa State University, from US National Weather Service radars', url: 'https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/' },
    maxzoom: 9, opacity: 0.8, refreshMs: 5 * 60_000, historyStart: '1995-01-01', history: 'Every 5 minutes since 1995; coarser colors before 2013. A few pictures are missing.',
    tiles: (ctx) => [`https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-${usRadar(ctx.time, Date.now())}/{z}/{x}/{y}.png`],
  },
  {
    id: 'precip-sat', name: 'Precipitation rate (satellite)', group: 'Weather', kind: 'raster', dated: true,
    legend: paletteLegend('IMERG_Precipitation_Rate'),
    desc: 'GPM IMERG global rainfall estimate, including oceans. Lags 1–2 days.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.8,
    tiles: gibsDaily('precip-sat', 'png'),
  },
  {
    id: 'cloudtop', name: 'Cloud top temperature', group: 'Weather', kind: 'raster', dated: true,
    legend: paletteLegend('MODIS_Terra_Cloud_Top_Temp_Day'),
    desc: 'MODIS Terra daytime cloud-top temperature — cold (high, stormy) tops show bright.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.7,
    tiles: gibsDaily('cloudtop', 'png'),
  },
  {
    id: 'truecolor', name: 'True color (MODIS Terra)', group: 'Imagery', kind: 'raster', dated: true,
    desc: 'Daily satellite photo mosaic of the whole planet: clouds, smoke plumes, dust, snow.',
    source: GIBS_SRC, maxzoom: 9, opacity: 1,
    tiles: gibsDaily('truecolor', 'jpg'),
  },
  {
    id: 'truecolor-viirs', name: 'True color (VIIRS NOAA-20)', group: 'Imagery', kind: 'raster', dated: true,
    desc: 'Higher-resolution daily mosaic from VIIRS, fewer swath gaps than MODIS.',
    source: GIBS_SRC, maxzoom: 9, opacity: 1,
    tiles: gibsDaily('truecolor-viirs', 'jpg'),
  },
  {
    id: 'nightlights', name: 'Night lights (Black Marble 2016)', group: 'Imagery', kind: 'raster',
    desc: 'Composite of Earth at night — where people and infrastructure are.',
    source: GIBS_SRC, maxzoom: 8, opacity: 0.9,
    tiles: gibs('VIIRS_Black_Marble', 'GoogleMapsCompatible_Level8', 'png', '2016-01-01'),
  },
  {
    id: 'aod', name: 'Aerosol optical depth', group: 'Air quality', kind: 'raster', dated: true,
    legend: paletteLegend('MODIS_Combined_MAIAC_L2G_AerosolOpticalDepth'),
    desc: 'MODIS MAIAC haze/smoke/dust loading — the best global daily proxy for particulate pollution.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.75,
    tiles: gibsDaily('aod', 'png'),
  },
  {
    id: 'aerosol-index', name: 'UV aerosol index (smoke/dust)', group: 'Air quality', kind: 'raster', dated: true,
    legend: paletteLegend('OMPS_NOAA21_NadirMapper_AerosolIndex_380'),
    desc: 'OMPS absorbing aerosol index, good for tracking wildfire smoke and Saharan dust over clouds.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.7,
    tiles: gibsDaily('aerosol-index', 'png'),
  },
  {
    id: 'co', name: 'Carbon monoxide (500 hPa)', group: 'Air quality', kind: 'raster', dated: true,
    legend: paletteLegend('AIRS_L2_Carbon_Monoxide_500hPa_Volume_Mixing_Ratio_Day'),
    desc: 'AIRS mid-troposphere CO — fire and industrial plumes in transport.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.65,
    tiles: gibsDaily('co', 'png'),
  },
  {
    id: 'sst', name: 'Sea surface temperature', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('GHRSST_L4_MUR_Sea_Surface_Temperature'),
    desc: 'GHRSST MUR daily analysis. Lags ~1 day.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.8,
    tiles: gibsDaily('sst', 'png'),
  },
  {
    id: 'sst-anom', name: 'SST anomaly', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies'),
    desc: 'How much warmer/colder than normal the ocean is today — marine heatwaves, El Niño.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.8,
    tiles: gibsDaily('sst-anom', 'png'),
  },
  {
    id: 'snow', name: 'Snow cover', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('MODIS_Terra_NDSI_Snow_Cover'),
    desc: 'MODIS Terra daily snow cover (NDSI).',
    source: GIBS_SRC, maxzoom: 8, opacity: 0.8,
    tiles: gibsDaily('snow', 'png'),
  },
];

// ============================================================== wind
const windLegend = (unit: string) =>
  legendRamp(WIND_STOPS.map(([, c]) => c.replace(/[\d.]+\)$/, '1)')), ['calm', `10 ${unit}`, '', `40+ ${unit}`]);
const GFS_SRC = { label: 'NOAA GFS via NOMADS', url: 'https://nomads.ncep.noaa.gov' };
const winds: WindDef[] = [
  {
    id: 'wind-surface', name: 'Wind (surface, animated)', group: 'Weather', kind: 'wind', level: 'surface', defaultOn: true,
    desc: 'Wind 10 m above ground from the latest GFS model run, 1° grid, nearest 3-hour forecast step.',
    source: GFS_SRC, refreshMs: 30 * 60_000, history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days) since the relay first ran.', legend: windLegend('m/s'),
  },
  {
    id: 'wind-850', name: 'Wind 850 hPa (~1.5 km)', group: 'Weather', kind: 'wind', level: '850',
    desc: 'Low-level flow above surface friction — shows fronts and moisture transport.',
    source: GFS_SRC, refreshMs: 30 * 60_000, history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days) since the relay first ran.', legend: windLegend('m/s'),
  },
  {
    id: 'wind-250', name: 'Jet stream 250 hPa (~10 km)', group: 'Weather', kind: 'wind', level: '250',
    desc: 'Upper-level winds at airliner cruise altitude — the jet streams.',
    source: GFS_SRC, refreshMs: 30 * 60_000, history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days) since the relay first ran.', legend: windLegend('m/s'),
  },
];

// ============================================================== registry
export const LAYERS: LayerDef[] = [
  aircraft,
  ships,
  satLayer('stations', 'Space stations', [255, 255, 255, 255], 'ISS, Tiangong and visiting vehicles.', 5),
  satLayer('visual', 'Brightest satellites', [255, 230, 120, 255], 'The ~150 objects visible to the naked eye.', 3, true),
  satLayer('starlink', 'Starlink constellation', [140, 200, 255, 220], 'SpaceX Starlink — ~8–10k satellites.', 1.4),
  satLayer('gps-ops', 'GPS constellation', [120, 255, 160, 255], 'Operational GPS satellites (MEO, ~20,000 km).', 3),
  satLayer('active', 'All active satellites', [200, 200, 220, 200], 'Every active payload CelesTrak tracks.', 1.2),
  satTrails,
  fires,
  quakes,
  events,
  daynight,
  ...FEED_LAYERS,
  ...MARINE_LAYERS,
  ...MAGNETIC_LAYERS,
  ...REFERENCE_LAYERS,
  ...LIGHTNING_LAYERS,
  ...winds,
  ...rasters,
  ...EXTRA_LAYERS,
];

// ============================================================== tooltips
export function tooltip(layerId: string, o: any, data: unknown, now = Date.now()): string | null {
  if (!o) return null;
  if (layerId === 'aircraft') {
    const p = o as Plane;
    const ft = p[5] != null ? `${fmt(Math.round(p[5] * 3.281))} ft` : '—';
    const kt = p[7] != null ? `${Math.round(p[7] * 1.944)} kt` : '—';
    return `<b>${esc(p[1] || p[0])}</b> <span class="dim">${esc(p[2])}</span><br>${p[6] ? 'on ground' : ft} · ${kt} · ${Math.round(p[8] ?? 0)}°` +
      (p[9] ? `<br>${p[9] > 0 ? '▲' : '▼'} ${fmt(Math.round(Math.abs(p[9]) * 196.85))} ft/min` : '') +
      (p[10] ? `<br><span class="dim">squawk ${esc(p[10])}${p[10] in DISTRESS ? ` ⚠ ${DISTRESS[p[10]]}` : ''}</span>` : '');
  }
  if (layerId === 'ships') {
    const s = o as Ship;
    const kind = aisTypeLabel(s[8]) ?? 'Type not reported';
    const flag = flagFromMmsi(s[0])?.country;
    return `<b>${esc(s[6] || 'MMSI ' + s[0])}</b><br>${esc(kind)}${flag ? ` · ${esc(flag)} flag` : ''}<br>${s[3] != null ? `${s[3].toFixed(1)} kn` : 'speed not given'}${s[4] != null && (s[3] ?? 1) > 0.3 ? ` · heading ${Math.round(s[4])}°` : ''}<br><span class="dim">MMSI ${s[0]} · ${Math.round((now - s[7]) / 60000)} min ago · click for details</span>`;
  }
  if (layerId === 'fires') {
    const f = o as Fire;
    return `<b>Fire hotspot</b><br>${f[2].toFixed(1)} MW radiative power<br><span class="dim">${esc(f[5].slice(0, 13))}:${esc(f[5].slice(13))} UTC · ${f[6] === 'N' ? 'night' : 'day'} pass · conf ${esc(f[4])}</span>`;
  }
  if (layerId === 'quakes') {
    const q = o as Quake;
    const ago = (now - q.time) / 3600_000;
    return `<b>M${q.mag.toFixed(1)}</b> ${esc(q.place)}<br>${ago < 1 ? Math.round(ago * 60) + ' min' : ago < 48 ? Math.round(ago) + ' h' : Math.round(ago / 24) + ' d'} ago · ${Math.round(q.depth)} km deep${q.tsunami ? '<br>⚠ tsunami flag' : ''}<br><span class="dim">click for USGS page</span>`;
  }
  if (layerId === 'eonet') {
    const e = o as EoEvent;
    return `<b>${esc(e.title)}</b><br>${esc(e.catTitle)} · ${esc(e.date.slice(0, 10))}<br><span class="dim">click for source</span>`;
  }
  if (layerId.startsWith('sat-') && data) {
    const p = o as SatPos;
    const r = (data as SatSet).recs[p.i];
    return `<b>${esc(r?.name ?? 'satellite')}</b><br>${fmt(Math.round(p.alt))} km altitude<br><span class="dim">NORAD ${esc(r?.norad)} · ${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}<br>click for next orbit</span>`;
  }
  return null;
}

