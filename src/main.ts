import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { Atlas, PROJECTIONS, type PointSet } from './atlas';
import { LAYERS, nightCenter, tooltip } from './layers';
import type { BasemapDef, Ctx, DeckDef, DemDef, FieldDef, FieldGrid, LayerDef, RasterDef, RGBA, WindDef } from './types';
import { esc, json, ramp } from './util';
import { GROUP_ORDER, MAP_Z } from './config';
import { onlyNearSide, stackFlat } from './depth';
import { followsTime, unavailableAt } from './time';
import { ageText, DATES, dateInfo, dateText, imageryDay, imageryIso, imagerySource, nearestTime, rangesOf, rangeText, type Remote } from './coverage';
import { GIBS_DATED } from '../shared/gibs-layers.mjs';
import { applyVisibleOrder, mergeOrder, nudge } from './order';
import { borderLayers, BORDER_SOURCE_LAYER, BORDERS_BOTTOM, REPLACED_BORDERS } from './borders';
import { addPlanetImage, BODIES, bodyById, imageTile, mercLat, planetImages, shownLayer, usgsTile, type Body, CLOSEUPS } from './planets';
import { capMesh, linesLegend, measureLegend, measureWhen, paintFog, paintMeasure, paintRings, ringCircle, ringMesh, sliceMesh, turnLines, type Drawing, type Extra, type Fog, type GiantLine, type Measure, type RingSheet, type World } from './giants';
import { MARS } from './mars';
import { MERCURY } from './mercury';
import { SMALL_TEXT } from './util';
import { MOON } from './moon';
import { findPlaces, fitPlaces, loadPlaces, namedPlaces, placesOn, placeZoom, sizeText, type Place } from './places';
import { SMALL_WORLDS } from './small';
import { VENUS } from './venus';
import { JUPITER } from './jupiter';
import { NEPTUNE, SATURN, URANUS } from './outer';
import { showSunHistory } from './sun-history';
import { radioCard, stopRadio, toggleRadio } from './radio';
import { offLimbImage, regionNote, solarB0, SUN_CHANNELS, sunMaps, sunPlaneMesh, type SunRegion } from './sun';
import { MeshBitmapLayer } from './sun-plane';
import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { setShipTrail, trailText, type ShipTrail } from './ship-trail';
import { eclipsed } from './shadows';
import { flightCard, setFlight, type Flight } from './flight';
import { angleBetween, craftAt, EARTH_RADIUS_KM, fmtDistance, gridLabels, gridLines, groupNearby, labelRows, RADIUS_KM, scaleBar, trackPaths, type Craft } from './context';
import { WindParticles, type WindGrid, type WindHost } from './wind';
import { MISSIONS, MOMENTS, presentAt, sitesAt } from '../shared/missions.mjs';
import { axis, fmtYears, KIND_LABEL, KIND_RGB, timeline, traverseAt, type TraverseRow } from './missions';
import { RE_KM } from './geomagnetic';
import { darkness, moonsAt, orbitCircle, sunlight, sunNote, type MoonData, type MoonNow } from './orbits';
import { FAR, FAR_MARK, IN_SPACE, sideView, SPACE_LINE } from './magnetosphere';
import { tagCard, tagLinks } from './marine';

// ------------------------------------------------------------------ state
type View = 'globe' | 'mercator' | 'atlas';
interface Status { loading: boolean; error: string | null; at: number | null; note?: string | null }

const todayUTC = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400_000).toISOString().slice(0, 10);
const saved = (() => { try { return JSON.parse(localStorage.getItem('ws:state') || '{}'); } catch { return {}; } })();

// Layers added in later versions start with their default on/off, not "off because the saved
// list predates them" (otherwise e.g. the base map's place names would vanish after an update).
const knownIds = new Set<string>(saved.known ?? (saved.enabled ? LAYERS.filter((l) => l.kind !== 'basemap').map((l) => l.id) : []));
const state = {
  enabled: new Set<string>([
    ...(saved.enabled ?? LAYERS.filter((l) => l.defaultOn).map((l) => l.id)),
    ...LAYERS.filter((l) => l.defaultOn && saved.enabled && !knownIds.has(l.id)).map((l) => l.id),
  ]),
  opacity: new Map<string, number>(Object.entries(saved.opacity ?? {})),
  /** Draw order of map + overlay layers, bottom → top (filled in once the defaults are known). */
  order: [] as string[],
  data: new Map<string, unknown>(),
  status: new Map<string, Status>(),
  timers: new Map<string, number>(),
  view: (saved.view ?? 'globe') as View,
  atlasProj: (saved.atlasProj ?? 'orthographic') as string,
  /** Layer groups expanded in the panel; null = default (groups with something on). */
  openGroups: (saved.openGroups ?? null) as string[] | null,
  /** Panel sections ("view", "time") folded away. Phones start with both folded, to leave room for layers. */
  closedControls: (saved.closedControls ?? (window.innerWidth <= 700 ? ['view', 'time'] : [])) as string[],
  /** Selected historical moment; null = live. */
  time: null as Date | null,
  /** Bumped whenever the time changes so late responses for an old time are dropped. */
  gen: 0,
  selection: null as Ctx['selection'],
  /** Which world is shown: 'earth' or a body id from planets.ts. */
  body: (saved.body && (saved.body === 'earth' || bodyById(saved.body)) ? saved.body : 'earth') as string,
  /** Chosen base map per body. */
  planetLayer: (saved.planetLayer ?? {}) as Record<string, string>,
  planetFeatures: (saved.planetFeatures ?? true) as boolean,
  /** Other worlds: official place names, as many as fit. */
  placeNames: (saved.placeNames ?? true) as boolean,
  /** Other worlds: lat/lon grid with equator, prime meridian and poles. */
  planetGrid: (saved.planetGrid ?? true) as boolean,
  /** Other worlds: the spacecraft mapping them. */
  planetCraft: (saved.planetCraft ?? true) as boolean,
  /** Giant planets: the measurement colored over each one's clouds ('' = none), how strongly, the field lines and the rings. */
  measures: (saved.measures ?? { jupiter: saved.jupMeasure ?? '' }) as Record<string, string>,
  measureOpacity: (saved.measureOpacity ?? saved.jupOpacity ?? 0.8) as number,
  fieldLines: (saved.fieldLines ?? saved.jupLines ?? false) as boolean,
  rings: (saved.rings ?? true) as boolean,
  moons: (saved.moons ?? true) as boolean,
  /** Giant planets: shade the night side. */
  planetNight: (saved.planetNight ?? true) as boolean,
  /** Giant planets: what only one of them has, by `planet-id`; missing = that one's own default. */
  extras: (saved.extras ?? {}) as Record<string, boolean>,
};
function persist() {
  try {
    localStorage.setItem('ws:state', JSON.stringify({
      enabled: [...state.enabled], known: LAYERS.map((l) => l.id), view: state.view, atlasProj: state.atlasProj,
      opacity: Object.fromEntries(state.opacity),
      order: state.order.length ? state.order : saved.order,
      openGroups: state.openGroups, closedControls: state.closedControls,
      body: state.body, planetLayer: state.planetLayer, planetFeatures: state.planetFeatures, placeNames: state.placeNames,
      planetGrid: state.planetGrid, planetCraft: state.planetCraft,
      measures: state.measures, measureOpacity: state.measureOpacity, fieldLines: state.fieldLines, rings: state.rings, moons: state.moons, planetNight: state.planetNight, extras: state.extras,
    }));
  } catch { /* storage unavailable */ }
}
// Live imagery uses yesterday: today's daily mosaics are still filling in.
const imageryDate = () => (state.time ? state.time.toISOString().slice(0, 10) : todayUTC(-1));
/** Which times each source has data for (see coverage.ts); null until the relay answers. */
let remote: Remote | null = null;
const selectedMs = () => state.time?.getTime() ?? null;
const imageDay = (id: string) => {
  const ranges = rangesOf(id, remote, Date.now());
  const d = ranges && imageryDay(ranges, selectedMs(), Date.now(), id);
  return d == null ? undefined : imageryIso(d, DATES[id].step);
};
const imageSource = (id: string) => {
  const ranges = rangesOf(id, remote, Date.now());
  return imagerySource(id, remote, ranges && imageryDay(ranges, selectedMs(), Date.now(), id));
};
const ctx = (): Ctx => ({
  imageDay, imageSource,
  date: imageryDate(),
  time: state.time,
  now: state.time ?? new Date(),
  selection: state.selection,
  globe: state.view === 'globe',
  select: (layer, id) => {
    state.selection = id == null ? null : { layer, id };
    renderSelection();
    rebuild();
  },
  layerData: (id) => state.data.get(id),
});
const byId = new Map(LAYERS.map((l) => [l.id, l]));

// ------------------------------------------------------------------ map
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  center: [10, 25],
  zoom: 1.6,
  attributionControl: { compact: true },
  maxPitch: 70,
});
// Planet base maps come from USGS in lon/lat; this protocol re-tiles them into web mercator.
maplibregl.addProtocol('planetimg', async (params) => ({ data: await imageTile(params.url) }));
maplibregl.addProtocol('usgs', async (params, abort) => ({ data: await usgsTile(params.url, abort.signal) }));
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
// Scale sits beside the zoom buttons (top right; see .maplibregl-ctrl-top-right in style.css).
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'top-right');

/** How close a click must be to a thin line or small dot, in pixels: fingers need more room than a mouse. */
const PICK_RADIUS = window.matchMedia('(pointer: coarse)').matches ? 14 : 5;
const overlay = new MapboxOverlay({
  interleaved: true,
  pickingRadius: PICK_RADIUS,
  layers: [],
  getTooltip: ({ object, layer, coordinate, x, y }) => {
    const measured = measureTip(coordinate, x, y);
    if (!object && measured) return { html: measured, className: 'tip' };
    if (!object || !layer) return null;
    if (layer.id === 'planet-craft') {
      return { html: object.members.map((m: any) =>
        `<b>${esc(m.name)}</b> <span class="dim">${fmtDistance(m.altKm)} · over ${fmtLatLon(m.lat, m.lon)}</span><br>${esc(m.craft.note)}`).join('<hr>'), className: 'tip' };
    }
    if (layer.id.startsWith('planet-moons')) {
      const m = object as MoonNow;
      return { html: `<b>${m.name}</b> <span class="dim">${(Math.round(m.km / 1000) * 1000).toLocaleString('en-US')} km from the center · over ${fmtLatLon(m.lat, m.lon)}${bodyById(m.name.toLowerCase()) ? ' · click to go there' : ''}</span><br>${esc(m.note)}${inShadow(m) ? '<br>In the planet’s shadow now: the moon is dark' : ''}`, className: 'tip' };
    }
    if (layer.id === 'planet-extra-ground' || layer.id === 'planet-extra-dots') return { html: object.tip, className: 'tip' };
    if (layer.id === 'planet-sites') {
      const s = object.site, when = (iso: string) => iso.slice(0, 10);
      const what = s.kind === 'entry' ? `entered the atmosphere ${when(s.at)}${object.mission.id === 'galileoprobe' ? ' · click for its readings' : ''}` : s.kind === 'impact' ? `impact ${when(s.at)}` : `landed ${when(s.at)}${s.end ? ` · last contact ${when(s.end)}` : ' · still working'}`;
      const drove = object.km != null ? ` · ${object.km.toFixed(1)} km driven by then` : '';
      return { html: `<b>${esc(object.name)}</b> <span class="dim">${esc(object.mission.agency)} · ${what}${drove}</span><br>${esc(object.mission.note)}`, className: 'tip' };
    }
    if (layer.id === 'planet-places') return { html: placeTip(object), className: 'tip' };
    if (layer.id === 'planet-features') {
      return { html: `<b>${esc(object.name)}</b> <span class="dim">${object.kind === 'landing' ? 'landing site' : object.kind === 'region' ? 'active region' : 'feature'}</span><br>${esc(object.note)}`, className: 'tip' };
    }
    const def = byId.get(layer.id.split(':')[0]); // "tags:all" is a second drawing of layer "tags"
    const now = (state.time ?? new Date()).getTime();
    const html = def?.kind === 'deck' && def.tooltip
      ? def.tooltip(object, state.data.get(def.id), now)
      : tooltip(def?.id ?? layer.id, object, state.data.get(def?.id ?? layer.id), now);
    return html ? { html, className: 'tip' } : null;
  },
});
map.addControl(overlay as unknown as maplibregl.IControl);

const atlas = new Atlas(document.getElementById('atlas') as HTMLCanvasElement);
// Each loaded data object gets a number, so the Atlas can tell when a layer's points changed.
const dataIds = new WeakMap<object, number>();
let nextDataId = 1;
const dataVersion = (v: unknown) => {
  if (v == null || typeof v !== 'object') return '0';
  if (!dataIds.has(v)) dataIds.set(v, nextDataId++);
  return String(dataIds.get(v));
};
atlas.points = () => {
  if (state.body !== 'earth') return planetAtlasSets();
  const now = Date.now();
  // Static layers can still change look over time (quake age colors, volcano status): refresh
  // every 10 minutes when live (a full re-render with fires on is ~300 ms), or when the selected
  // time changes. New data always refreshes immediately.
  const when = state.time ? `t${state.time.getTime()}` : `m${Math.floor(now / 600_000)}`;
  return deckDefs().flatMap((d) => {
    if ((!d.atlas && !d.atlasLines) || !state.data.has(d.id)) return [];
    const data = state.data.get(d.id);
    const dynamic = !!d.tickMs && d.tickMs < 60_000; // satellites: positions change every tick
    return [{
      id: d.id,
      version: `${dataVersion(data)}:${dynamic ? (state.time ? when : Math.floor(now / d.tickMs!)) : when}`,
      dynamic,
      points: () => (d.atlas ? d.atlas(data, ctx()) : []),
      lines: d.atlasLines ? () => d.atlasLines!(data, ctx()) : undefined,
    }];
  });
};

// ------------------------------------------------------------------ wind particles
const mapHost: WindHost = {
  project(lon, lat) {
    if (!(Math.abs(lat) <= 90) || !Number.isFinite(lon)) return null; // LngLat throws on these
    const tr = (map as any).transform;
    if (map.getProjection()?.type === 'globe' && tr?.isLocationOccluded?.(new maplibregl.LngLat(lon, lat))) return null;
    const p = map.project([lon, lat]);
    const c = map.getCanvas();
    if (p.x < -20 || p.y < -20 || p.x > c.clientWidth + 20 || p.y > c.clientHeight + 20) return null;
    return [p.x, p.y];
  },
  unproject(x, y) {
    const ll = map.unproject([x, y]);
    if (!Number.isFinite(ll.lng) || Math.abs(ll.lat) > 85) return null;
    const back = map.project(ll);
    if (Math.abs(back.x - x) > 2 || Math.abs(back.y - y) > 2) return null; // off the globe
    return [((ll.lng + 540) % 360) - 180, ll.lat];
  },
  degPerPx: () => 360 / (512 * 2 ** map.getZoom()),
};
const atlasHost: WindHost = {
  project: (lon, lat) => atlas.projectPoint(lon, lat),
  unproject: (x, y) => atlas.invertPoint(x, y),
  degPerPx: () => atlas.degPerPx(),
};
const wind = new WindParticles(document.getElementById('wind') as HTMLCanvasElement, mapHost);
map.on('move', () => { wind.viewChanged(); if (state.body !== 'earth') rebuild(); });
map.on('move', checkNearSide);
map.on('resize', checkNearSide);
map.on('resize', () => wind.viewChanged());
map.on('movestart', () => wind.setPaused(true));
map.on('moveend', () => wind.setPaused(false));
atlas.onChange = () => { wind.viewChanged(); updateBodyScale(); };
// Handy for poking at things from the devtools console during development.
if (import.meta.env.DEV) Object.assign(window, { __ws: { map, atlas, wind, state, overlay, rebuild: () => rebuild(), select: (layer: string, id: string | number | null) => ctx().select(layer, id) } });

async function loadWind(def: WindDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    const t = state.time ? `&time=${state.time.toISOString()}` : '';
    const res = await fetch(`/api/wind?level=${def.level}${t}`);
    const grid = await res.json();
    if (!res.ok || grid.error) throw new Error(grid.error || `HTTP ${res.status}`);
    if (!state.enabled.has(def.id) || gen !== state.gen) return;
    if (grid.unavailable) {
      state.data.delete(def.id);
      wind.setGrid(null);
      setStatus(def.id, { loading: false, at: null, note: grid.short ?? 'not recorded' });
      return;
    }
    state.data.set(def.id, grid);
    wind.setGrid(grid as WindGrid);
    setStatus(def.id, { loading: false, at: Date.now(), note: null });
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

let styleReady = false;
map.on('style.load', () => {
  styleReady = true;
  addBorders();
  applyView();
  if (state.body === 'earth') {
    for (const id of state.enabled) enable(id);
    // Base map parts the user switched off start hidden.
    for (const d of LAYERS) if (d.kind === 'basemap' && !state.enabled.has(d.id)) setBasemap(d, false);
  } else applyBody();
  rebuild();
});
map.on('click', (e) => {
  // Clicking empty map clears selection.
  const hit = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: PICK_RADIUS });
  if (!hit && state.selection) ctx().select('', null);
});

// ------------------------------------------------------------------ layers
// Layers flagged unavailable for the selected time are skipped even if they hold data.
const deckDefs = () => LAYERS.filter((l): l is DeckDef =>
  l.kind === 'deck' && state.enabled.has(l.id) && !state.status.get(l.id)?.note)
  .sort((a, b) => rankOf(a.id) - rankOf(b.id));
// Map (non-deck) layers stack by group, bottom to top; borders and labels stay above all of them.
type MapDef = RasterDef | FieldDef | DemDef;
const mapOrder = LAYERS.filter((l): l is MapDef => l.kind === 'raster' || l.kind === 'field' || (l.kind === 'dem' && l.mode === 'relief'))
  .map((l, i) => ({ l, i }))
  .sort((a, b) => MAP_Z.indexOf(a.l.group) - MAP_Z.indexOf(b.l.group) || a.i - b.i)
  .map((x) => x.l);
/** Style layer ids each def has added (bottom → top). */
const mapLayerIds = new Map<string, string[]>();

// ---- user draw order: map layers by group, then overlays (deck) on top, until the user drags
// legends around. Wind particles (own canvas) and base map parts aren't part of it.
type OrderDef = MapDef | DeckDef;
const isMapDef = (l: LayerDef): l is MapDef => l.kind === 'raster' || l.kind === 'field' || (l.kind === 'dem' && l.mode === 'relief');
const isOrderable = (l: LayerDef): l is OrderDef => isMapDef(l) || (l.kind === 'deck' && !l.cardOnly);
state.order = mergeOrder(saved.order, [...mapOrder.map((l) => l.id), ...LAYERS.filter((l) => l.kind === 'deck').map((l) => l.id)]);
let orderRank = new Map<string, number>();
const rankOf = (id: string) => orderRank.get(id) ?? -1;
const reindexOrder = () => { orderRank = new Map(state.order.map((id, i) => [id, i])); };
reindexOrder();
/** First style layer of the nearest map layer drawn above this one (undefined: nothing above). */
function mapLayerAbove(id: string): string | undefined {
  for (const above of state.order.slice(rankOf(id) + 1)) {
    const ids = mapLayerIds.get(above);
    if (ids?.length && map.getLayer(ids[0])) return ids[0];
  }
  return undefined;
}
/** Re-stack everything after the order changed. */
function applyOrder() {
  reindexOrder();
  if (styleReady && state.body === 'earth') {
    let before = dataLayersTop();
    for (const id of [...state.order].reverse()) {
      const ids = (mapLayerIds.get(id) ?? []).filter((lid) => map.getLayer(lid));
      if (!ids.length) continue;
      for (const lid of ids) map.moveLayer(lid, before);
      before = ids[0];
    }
  }
  persist();
  rebuild();
  atlas.redraw();
}

function setStatus(id: string, s: Partial<Status>) {
  const prev = state.status.get(id) ?? { loading: false, error: null, at: null };
  state.status.set(id, { ...prev, ...s });
  renderStatus(id);
  if ('note' in s && (s.note ?? null) !== (prev.note ?? null)) renderLegend();
}

async function loadDeck(def: DeckDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    const data = await def.load(ctx());
    if (!state.enabled.has(def.id) || gen !== state.gen) return;
    // The relay answers { unavailable } for expected gaps (e.g. missing API key): a note, not an error.
    if ((data as any)?.unavailable) {
      state.data.delete(def.id);
      setStatus(def.id, { loading: false, at: null, note: (data as any).short ?? 'needs API key' });
      const row = document.querySelector(`.layer[data-id="${def.id}"] .hist`);
      if (row) row.textContent = `⏱ ${(data as any).unavailable}`;
      rebuild();
      return;
    }
    state.data.set(def.id, data);
    const hist = document.querySelector(`.layer[data-id="${def.id}"] .hist`);
    if (hist && def.history) hist.textContent = `⏱ ${def.history}`;
    setStatus(def.id, { loading: false, at: Date.now(), note: null });
    rebuild();
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

function firstLabelLayer(): string | undefined {
  return map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
}
/** Data layers stack below this: the borders, or the labels if the base map has no borders. */
function dataLayersTop(): string | undefined {
  return map.getLayer(BORDERS_BOTTOM) ? BORDERS_BOTTOM : firstLabelLayer();
}
/** Swap the base map's dim borders for ours (see borders.ts), just under the labels. */
function addBorders() {
  const base: any = map.getStyle().layers.find((l: any) => l['source-layer'] === BORDER_SOURCE_LAYER);
  if (!base || map.getLayer(BORDERS_BOTTOM)) return;
  const before = firstLabelLayer();
  for (const l of borderLayers(base.source)) map.addLayer(l, before);
  for (const id of REPLACED_BORDERS) if (map.getLayer(id)) map.removeLayer(id);
}
function beforeIdFor(def: MapDef): string | undefined {
  return mapLayerAbove(def.id) ?? dataLayersTop();
}
function removeMapLayers(id: string) {
  for (const lid of mapLayerIds.get(id) ?? []) {
    if (map.getLayer(lid)) map.removeLayer(lid);
    if (map.getSource(lid)) map.removeSource(lid);
  }
  mapLayerIds.delete(id);
  if (id === 'terrain3d') map.setTerrain(null);
  rebuild(); // overlays that sat under this layer re-resolve their place
}
function setMapOpacity(id: string, v: number) {
  for (const lid of mapLayerIds.get(id) ?? []) {
    const t = map.getLayer(lid)?.type;
    if (t === 'raster') map.setPaintProperty(lid, 'raster-opacity', v);
    else if (t === 'color-relief') map.setPaintProperty(lid, 'color-relief-opacity', v);
    else if (t === 'hillshade') map.setPaintProperty(lid, 'hillshade-exaggeration', 0.6 * v);
  }
}
const attribution = (def: LayerDef) => `<a href="${def.source.url}" target="_blank" rel="noopener">${def.source.label}</a>`;
const opacityOf = (def: MapDef) => state.opacity.get(def.id) ?? (def.kind === 'dem' ? 0.85 : def.opacity ?? 1);

async function loadRaster(def: RasterDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    if (GIBS_DATED[def.id]) { await coverageReady; drawnDay.set(def.id, imageDay(def.id)); }
    const got = await def.tiles(ctx());
    if (!state.enabled.has(def.id) || !styleReady || gen !== state.gen) return;
    if (!Array.isArray(got)) {
      removeMapLayers(def.id);
      setStatus(def.id, { loading: false, at: null, note: got.short ?? 'unavailable' });
      const hist = document.querySelector(`.layer[data-id="${def.id}"] .hist`);
      if (hist) hist.textContent = `⏱ ${got.unavailable}`;
      return;
    }
    const tiles = got;
    // Composite layers get one source per URL, stacked (e.g. GOES-East + GOES-West + Himawari).
    const urls = def.composite ? tiles.map((t) => [t]) : [tiles];
    const ids = urls.map((_, i) => (i ? `${def.id}#${i}` : def.id));
    const existing = mapLayerIds.get(def.id);
    if (existing && existing.length === ids.length && ids.every((lid) => map.getSource(lid))) {
      ids.forEach((lid, i) => (map.getSource(lid) as maplibregl.RasterTileSource).setTiles(urls[i]));
    } else {
      removeMapLayers(def.id);
      const before = beforeIdFor(def);
      ids.forEach((lid, i) => {
        map.addSource(lid, { type: 'raster', tiles: urls[i], tileSize: def.tileSize ?? 256, maxzoom: def.maxzoom, attribution: attribution(def) });
        map.addLayer({ id: lid, type: 'raster', source: lid, paint: { 'raster-opacity': opacityOf(def), 'raster-fade-duration': 200 } }, before);
      });
      mapLayerIds.set(def.id, ids);
      rebuild();
    }
    if (def.history) { const hist = document.querySelector(`.layer[data-id="${def.id}"] .hist`); if (hist) hist.textContent = `⏱ ${def.history}`; }
    setStatus(def.id, { loading: false, at: Date.now(), note: null });
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

// ---- gridded fields (GFS temperature, wind speed): painted into a web-mercator image
const MERC_LAT = 85.0511287798;
/** Radius of the globe other worlds are drawn on, in meters: MapLibre's Earth. */
const RE_M = RE_KM * 1000;
function renderField(g: FieldGrid, stops: [number, RGBA][]): string {
  const W = 720, H = 720;
  const lo = stops[0][0], hi = stops[stops.length - 1][0];
  const lut = Array.from({ length: 256 }, (_, i) => ramp(stops, lo + ((hi - lo) * i) / 255));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c2 = canvas.getContext('2d')!;
  const img = c2.createImageData(W, H);
  const { nx, ny, lo1, la1, dx, dy, values } = g;
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / H))) * 180) / Math.PI;
    const fy = Math.min(ny - 1.001, Math.max(0, (la1 - lat) / dy));
    const y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const lon = -180 + ((x + 0.5) / W) * 360;
      let fx = (lon - lo1) / dx;
      fx = ((fx % nx) + nx) % nx;
      const x0 = Math.floor(fx), x1 = (x0 + 1) % nx, tx = fx - x0;
      const a = values[y0 * nx + x0], b = values[y0 * nx + x1], c = values[(y0 + 1) * nx + x0], d = values[(y0 + 1) * nx + x1];
      const v = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      const col = lut[Math.max(0, Math.min(255, Math.round(((v - lo) / (hi - lo)) * 255)))];
      const k = (y * W + x) * 4;
      img.data[k] = col[0]; img.data[k + 1] = col[1]; img.data[k + 2] = col[2]; img.data[k + 3] = col[3];
    }
  }
  c2.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}
async function loadField(def: FieldDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    const g = await def.load(ctx());
    if (!state.enabled.has(def.id) || !styleReady || gen !== state.gen) return;
    if ((g as any).unavailable) {
      removeMapLayers(def.id);
      state.data.delete(def.id);
      setStatus(def.id, { loading: false, at: null, note: (g as any).short ?? 'not recorded' });
      return;
    }
    state.data.set(def.id, g);
    const url = renderField(g, def.stops);
    const coordinates: [[number, number], [number, number], [number, number], [number, number]] =
      [[-180, MERC_LAT], [180, MERC_LAT], [180, -MERC_LAT], [-180, -MERC_LAT]];
    const src = map.getSource(def.id) as maplibregl.ImageSource | undefined;
    if (src) src.updateImage({ url, coordinates });
    else {
      map.addSource(def.id, { type: 'image', url, coordinates });
      map.addLayer({ id: def.id, type: 'raster', source: def.id, paint: { 'raster-opacity': opacityOf(def), 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, beforeIdFor(def));
      mapLayerIds.set(def.id, [def.id]);
      rebuild();
    }
    setStatus(def.id, { loading: false, at: Date.now(), note: null });
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

// ---- base map parts (borders, names, roads): toggle the style's own layers
function basemapLayers(def: BasemapDef) {
  return map.getStyle().layers.filter((l: any) =>
    (!def.sourceLayers || def.sourceLayers.includes(l['source-layer'])) && (!def.types || def.types.includes(l.type)) && (def.sourceLayers || def.types));
}
function setBasemap(def: BasemapDef, on: boolean) {
  if (!styleReady || state.body !== 'earth') return;
  for (const l of basemapLayers(def)) map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
  setStatus(def.id, { loading: false, error: null, at: on ? Date.now() : null });
}

// ---- terrain: shaded color relief, or real 3D terrain
const TERRARIUM = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
function demSource(id: string) {
  if (!map.getSource(id)) {
    map.addSource(id, {
      type: 'raster-dem', tiles: TERRARIUM, tileSize: 256, maxzoom: 14, encoding: 'terrarium',
      attribution: '<a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Terrain Tiles (Mapzen/AWS)</a>',
    });
  }
}
function loadDem(def: DemDef) {
  if (!styleReady || state.body !== 'earth') return;
  if (def.mode === 'relief') {
    if (!mapLayerIds.has(def.id)) {
      demSource('dem-relief');
      const before = beforeIdFor(def);
      map.addLayer({
        id: 'elevation-relief', type: 'color-relief', source: 'dem-relief',
        paint: {
          'color-relief-opacity': opacityOf(def),
          'color-relief-color': ['interpolate', ['linear'], ['elevation'],
            -8000, '#08306b', -4000, '#2171b5', -1000, '#4a98d0', -50, '#9ecae1', 0, '#2a7f3b', 300, '#5e9c4e',
            1000, '#c9b26a', 2500, '#8c5a2b', 4000, '#d9d0c7', 6000, '#ffffff'],
        },
      }, before);
      map.addLayer({ id: 'elevation-hillshade', type: 'hillshade', source: 'dem-relief', paint: { 'hillshade-exaggeration': 0.6 * opacityOf(def), 'hillshade-shadow-color': '#000000' } }, before);
      mapLayerIds.set(def.id, ['elevation-relief', 'elevation-hillshade']);
    }
  } else {
    demSource('dem-terrain');
    map.setTerrain({ source: 'dem-terrain', exaggeration: 1.5 });
    mapLayerIds.set(def.id, []);
    if (map.getPitch() < 20 && state.view !== 'atlas') map.easeTo({ pitch: 55, duration: 800 });
  }
  setStatus(def.id, { loading: false, error: null, at: Date.now() });
}

/** Why a layer can't show the selected time, or null if it can. */
const unavailable = (def: LayerDef) => {
  const known = GIBS_DATED[def.id] && state.time && rangesOf(def.id, remote, Date.now());
  return unavailableAt(def, state.time) ?? (known && !imageDay(def.id) ? 'no data' : null);
};
/** Satellite day each dated layer was last drawn for, to redraw when a newer one is published. */
const drawnDay = new Map<string, string | undefined>();
async function loadCoverage() {
  try { remote = await json<Remote>('/api/coverage'); } catch (e) { console.warn('coverage', e); return; }
  for (const id of drawnDay.keys()) if (state.enabled.has(id) && drawnDay.get(id) !== imageDay(id)) enable(id);
  for (const l of LAYERS) renderStatus(l.id);
  renderLegend();
}
// Dated imagery waits for this, but not for long: without it, it asks for yesterday.
const coverageReady = Promise.race([loadCoverage(), new Promise((r) => setTimeout(r, 6000))]);
setInterval(loadCoverage, 15 * 60_000);
/** Remove whatever a layer currently shows, without turning it off. */
function clearShown(id: string) {
  const def = byId.get(id)!;
  clearInterval(state.timers.get(id));
  state.timers.delete(id);
  state.data.delete(id);
  if (def.kind === 'raster' || def.kind === 'field' || def.kind === 'dem') removeMapLayers(id);
  else if (def.kind === 'wind') wind.setGrid(null);
  if (state.selection?.layer === id) { state.selection = null; renderSelection(); }
}

function enable(id: string) {
  const def = byId.get(id);
  if (!def || !styleReady || state.body !== 'earth') return;
  const na = unavailable(def);
  if (na) {
    clearShown(id);
    setStatus(id, { loading: false, error: null, at: null, note: na });
    rebuild();
    return;
  }
  setStatus(id, { note: null });
  const load = () =>
    def.kind === 'deck' ? loadDeck(def)
      : def.kind === 'wind' ? loadWind(def)
        : def.kind === 'field' ? loadField(def)
          : def.kind === 'dem' ? loadDem(def)
            : def.kind === 'basemap' ? setBasemap(def, true)
              : loadRaster(def);
  load();
  clearInterval(state.timers.get(id));
  // A past moment doesn't change, so only live data refreshes on a timer.
  const refresh = 'refreshMs' in def ? def.refreshMs : undefined;
  if (refresh && !state.time) state.timers.set(id, window.setInterval(load, Math.min(refresh, 24 * 3600_000))); // over 24.8 days the browser's timer wraps and fires nonstop
}
function disable(id: string) {
  const def = byId.get(id)!;
  clearInterval(state.timers.get(id));
  state.timers.delete(id);
  if (def.kind === 'raster' || def.kind === 'field' || def.kind === 'dem') {
    removeMapLayers(id);
    state.data.delete(id);
  } else if (def.kind === 'basemap') {
    setBasemap(def, false);
  } else if (def.kind === 'wind') {
    state.data.delete(id);
    wind.setGrid(null);
  } else {
    state.data.delete(id);
    if (state.selection?.layer === id) { state.selection = null; renderSelection(); }
  }
  setStatus(id, { loading: false, error: null, at: null, note: null });
  rebuild();
}
function toggle(id: string, on: boolean) {
  // Only one wind level animates at a time.
  if (on && byId.get(id)?.kind === 'wind') {
    for (const other of LAYERS) if (other.kind === 'wind' && other.id !== id && state.enabled.has(other.id)) {
      state.enabled.delete(other.id);
      state.data.delete(other.id);
      clearInterval(state.timers.get(other.id));
      setStatus(other.id, { loading: false, error: null, at: null });
      const cb = document.querySelector<HTMLInputElement>(`.layer[data-id="${other.id}"] input[type=checkbox]`);
      if (cb) cb.checked = false;
    }
  }
  on ? state.enabled.add(id) : state.enabled.delete(id);
  on ? enable(id) : disable(id);
  persist();
  renderLegend();
}


let rebuildQueued = false;
/** Zoomed in far enough that no part of the far side is on screen (see depth.ts). */
let nearOnly = false;
const nearSideOnly = () => { const box = map.getContainer(); return state.view === 'globe' && onlyNearSide(map.getZoom(), map.getPitch(), box.clientWidth, box.clientHeight); };
function checkNearSide() { if (nearSideOnly() !== nearOnly) rebuild(); }
function rebuild() {
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => {
    rebuildQueued = false;
    nearOnly = nearSideOnly();
    const c = ctx();
    if (state.body !== 'earth') {
      overlay.setProps({ layers: stackFlat(planetDeckLayers(), nearOnly) });
      const s = state.planetNight && currentBody() ? sunlightNow(currentBody()!) : null;
      atlas.night = s ? () => s.night : null;
      atlas.redraw();
      return;
    }
    const layers = deckDefs().flatMap((d) => {
      if (!state.data.has(d.id)) return [];
      const out = d.render(state.data.get(d.id), c);
      const list = out == null ? [] : Array.isArray(out) ? out : [out];
      // Under whichever map layer the user put above it; on top of everything otherwise.
      const beforeId = mapLayerAbove(d.id);
      const opacity = state.opacity.get(d.id);
      return beforeId || opacity != null ? list.map((l) => l.clone({ beforeId, ...(opacity != null ? { opacity } : {}) } as any)) : list;
    });
    overlay.setProps({ layers: stackFlat(layers, nearOnly) });
    renderCards(c);
    atlas.night = state.enabled.has('daynight') ? () => nightCenter(state.time) : null;
    atlas.redraw();
  });
}
// Animated layers (satellites, terminator) re-render on their own cadence.
const lastTick = new Map<string, number>();
let lastCraftDraw = 0;
setInterval(() => {
  const now = Date.now();
  let dirty = false;
  for (const d of deckDefs()) {
    if (!d.tickMs) continue;
    if (now - (lastTick.get(d.id) ?? 0) >= d.tickMs) { lastTick.set(d.id, now); dirty = true; }
  }
  if (dirty) rebuild();
  // Spacecraft and moons move along their tracks: redraw other worlds every 20 s.
  if (state.body !== 'earth' && ((state.planetCraft && craftData) || moonData) && now - lastCraftDraw > 20_000) {
    lastCraftDraw = now;
    const b = currentBody();
    if (b) { setPlanetLabels(b); renderCraftList(b); if (moonData && !state.time) setPlanetNight(b); atlas.redraw(); }
    rebuild();
  }
  renderClock();
}, 1000);

// ------------------------------------------------------------------ view
function applyView() {
  const atlasOn = state.view === 'atlas';
  document.body.dataset.view = state.view;
  atlas.visible = atlasOn;
  wind.setHost(atlasOn ? atlasHost : mapHost);
  if (atlasOn) {
    atlas.setProjection(state.atlasProj);
    const b = currentBody();
    if (b?.dated) paintAtlas(b);
    atlas.redraw();
  }
  else if (styleReady) {
    map.setProjection({ type: state.view });
    map.resize();
  }
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  (document.getElementById('proj') as HTMLSelectElement).disabled = !atlasOn;
  if (styleReady) rebuild(); // some overlays exist only in one view (the Sun's image sheet)
  if (styleReady && currentBody()) { renderExtraNotes(currentBody()!); renderLegend(); }
  updateBodyScale();
}

// ------------------------------------------------------------------ panel
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const panel = $('#layers');
const groups = [...new Set(LAYERS.map((l) => l.group))];
groups.sort((a, b) => GROUP_ORDER.indexOf(a) - GROUP_ORDER.indexOf(b));

const groupOf = new Map(LAYERS.map((l) => [l.id, l.group]));
const sections = new Map<string, HTMLDetailsElement>();
const isOpen = (g: string) =>
  state.openGroups ? state.openGroups.includes(g) : LAYERS.some((l) => l.group === g && state.enabled.has(l.id));
function saveOpenGroups() {
  state.openGroups = groups.filter((g) => sections.get(g)!.open);
  persist();
}

const toolbar = document.createElement('div');
toolbar.className = 'layers-toolbar';
toolbar.innerHTML = `<span class="dim">Layers</span><button class="link" data-act="open">expand all</button><button class="link" data-act="close">collapse all</button>`;
toolbar.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).dataset.act;
  if (!act) return;
  sections.forEach((d) => (d.open = act === 'open'));
  saveOpenGroups();
});
panel.appendChild(toolbar);

for (const g of groups) {
  const sec = document.createElement('details');
  sec.className = 'group';
  sec.open = isOpen(g);
  sec.innerHTML = `<summary><span class="chev" aria-hidden="true"></span><span class="gname">${g}</span><span class="badge" id="gb-${g.replace(/\W/g, '')}"></span></summary>`;
  sec.addEventListener('toggle', saveOpenGroups);
  sections.set(g, sec);
  for (const def of LAYERS.filter((l) => l.group === g)) {
    const row = document.createElement('div');
    row.className = 'layer';
    row.dataset.id = def.id;
    row.innerHTML = `
      <label>
        <input type="checkbox" ${state.enabled.has(def.id) ? 'checked' : ''}>
        <span class="name">${def.name}</span>
        <span class="status" id="st-${def.id}"></span>
      </label>
      <div class="when" id="wh-${def.id}"></div>
      <div class="more">
        <p>${def.desc} <a href="${def.source.url}" target="_blank" rel="noopener">${def.source.label}</a></p>
        <p class="hist">⏱ ${def.history ?? ((def as RasterDef).dated ? 'Daily, any past date.' : 'Fixed dataset.')}</p>
        <p class="avail"></p>
      </div>`;
    row.querySelector<HTMLInputElement>('input[type=checkbox]')!.addEventListener('change', (e) => toggle(def.id, (e.target as HTMLInputElement).checked));
    sec.appendChild(row);
  }
  panel.appendChild(sec);
}

// ------------------------------------------------------------------ layer details popover
// Hovering (or focusing) a layer row shows its description, source and history in a box to the
// right of the panel, so rows never jump. The box stays open while the pointer is over it, so
// its links (data source) can be clicked.
const info = $('#layer-info');
let infoRow: HTMLElement | null = null;
let infoHide = 0;
function showLayerInfo(row: HTMLElement) {
  if (window.innerWidth <= 700) return; // phones: details are shown inline instead (CSS)
  clearTimeout(infoHide);
  infoRow?.classList.remove('info-open');
  infoRow = row;
  row.classList.add('info-open');
  const name = row.querySelector('.name')?.textContent ?? '';
  const status = row.querySelector('.status') as HTMLElement | null;
  const statusText = status?.textContent ? `${status.textContent}${status.title ? ` · ${status.title}` : ''}` : '';
  info.innerHTML = `<h4>${esc(name)}</h4>${statusText ? `<div class="status-line small">${esc(statusText)}</div>` : ''}` +
    [...row.querySelectorAll('.more p')].map((p) => p.outerHTML).join('');
  info.hidden = false;
  // Beside the panel, level with the row; kept on screen, with the arrow pointing at the row.
  const panelBox = $('#panel').getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  const h = info.offsetHeight;
  const top = Math.max(8, Math.min(window.innerHeight - h - 8, rowBox.top - 6));
  info.style.left = `${panelBox.right + 10}px`;
  info.style.top = `${top}px`;
  info.style.setProperty('--arrow-y', `${Math.max(8, Math.min(h - 18, rowBox.top + rowBox.height / 2 - top - 5))}px`);
}
function hideLayerInfo(delay = 120) {
  clearTimeout(infoHide);
  infoHide = window.setTimeout(() => { info.hidden = true; infoRow?.classList.remove('info-open'); infoRow = null; }, delay);
}
panel.addEventListener('pointerover', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.layer');
  if (row && row !== infoRow) showLayerInfo(row);
  else if (row) clearTimeout(infoHide);
  else hideLayerInfo(); // group headings, toolbar
});
panel.addEventListener('pointerleave', () => hideLayerInfo());
panel.addEventListener('focusin', (e) => { const row = (e.target as HTMLElement).closest<HTMLElement>('.layer'); if (row) showLayerInfo(row); });
panel.addEventListener('focusout', () => hideLayerInfo());
panel.addEventListener('scroll', () => hideLayerInfo(0), true);
info.addEventListener('pointerenter', () => clearTimeout(infoHide));
info.addEventListener('pointerleave', () => hideLayerInfo());

function ago(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
}
/** "2 on" badge (red if any layer in the group errored) so closed groups still show what's active. */
function renderGroupBadge(g: string) {
  const el = document.getElementById(`gb-${g.replace(/\W/g, '')}`);
  if (!el) return;
  const ids = LAYERS.filter((l) => l.group === g && state.enabled.has(l.id)).map((l) => l.id);
  el.textContent = ids.length ? `${ids.length} on` : '';
  el.classList.toggle('err', ids.some((id) => state.status.get(id)?.error));
}
const infoFor = (id: string) => dateInfo(id, remote, selectedMs(), Date.now(), state.data.get(id), state.status.get(id)?.note);
// Sources that only have the last hours: "live" is where their data is.
const jumpButton = (id: string, t: number) => (state.time && DATES[id].last != null && t > Date.now() - 3 * 3600_000)
  ? '<button class="link" data-jump="live">Go live</button>'
  : `<button class="link" data-jump="${t}">Go to ${dateText(t, DATES[id].step)}</button>`;
/** A month's average counts from the month's end. */
const ageFrom = (t: number, step?: string) => (step === 'month' ? Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1) : t);
/** One line on how a layer's data relates to the selected time; empty when it is current. */
function whenHtml(id: string, withButton = true) {
  const i = infoFor(id), d = DATES[id], jump = withButton && i.jump != null ? ` ${jumpButton(id, i.jump)}` : '';
  if (i.state === 'old') return `From <b>${dateText(i.shown!, d.step)}</b>, ${ageText((d.step ? Date.parse(new Date(selectedMs() ?? Date.now()).toISOString().slice(0, 10)) : selectedMs() ?? Date.now()) - ageFrom(i.shown!, d.step))} ${state.time ? 'earlier' : 'old'}.${jump}`;
  if (i.shown != null && GIBS_DATED[id] && imageSource(id)[2]) return `From the satellite <b>${imageSource(id)[2]}</b>: the usual one has nothing for this day.`;
  if (i.state === 'missing') return `${d.outside && !state.status.get(id)?.note ? `Showing ${d.outside}.` : 'Nothing for this time.'}${jump}`;
  return '';
}
function renderWhen(id: string) {
  const s = state.status.get(id), el = $(`#wh-${id}`);
  const html = state.enabled.has(id) && s && !s.loading && !s.error ? whenHtml(id) : '';
  if (el.innerHTML !== html) el.innerHTML = html;
  const text = rangeText(id, rangesOf(id, remote, Date.now()), Date.now());
  el.parentElement!.querySelector('.avail')!.textContent = text ? `📅 Available: ${text}` : '';
  scheduleDates();
}
function renderStatus(id: string) {
  const el = document.getElementById(`st-${id}`);
  if (!el) return;
  const s = state.status.get(id);
  const def = byId.get(id)!;
  const row = el.closest('.layer') as HTMLElement;
  row.classList.toggle('on', state.enabled.has(id));
  row.classList.toggle('err', !!s?.error);
  row.classList.toggle('na', state.enabled.has(id) && !!s?.note);
  renderGroupBadge(groupOf.get(id)!);
  renderWhen(id);
  if (!state.enabled.has(id) || !s) { el.textContent = ''; el.title = ''; return; }
  if (s.note) { el.textContent = s.note; el.title = def.history ?? ''; return; }
  if (s.loading) { el.textContent = 'loading…'; el.title = ''; return; }
  if (s.error) { el.textContent = 'error'; el.title = s.error; return; }
  const data = state.data.get(id);
  let count = (def.kind === 'deck' || def.kind === 'field') && def.count && data != null ? def.count(data as any, ctx().now.getTime()) : '';
  if (def.kind === 'wind' && data) {
    const g = data as WindGrid;
    const hh = (t: number) => new Date(t).toISOString().slice(11, 13);
    count = `GFS ${hh(g.refTime)}Z +${g.forecastHour}h`;
    el.title = `model run ${new Date(g.refTime).toISOString().slice(0, 16)}Z, valid ${new Date(g.validTime).toISOString().slice(0, 16)}Z`;
    el.textContent = count;
    return;
  }
  const shown = DATES[id]?.step && !count ? infoFor(id).shown : null;
  el.textContent = count || (s.at ? (shown != null ? dateText(shown, DATES[id].step) : 'on') : '');
  el.title = s.at ? `updated ${ago(s.at)} ago` : '';
}
let cardsHtml = '';
const openCards = new Set<string>(); // on phones a card is only its title until tapped
function renderCards(c: Ctx) {
  const html = state.body !== 'earth' ? '' : LAYERS.filter((l): l is DeckDef => l.kind === 'deck' && !!l.card && state.enabled.has(l.id) && state.data.has(l.id) && !state.status.get(l.id)?.note)
    .map((d) => { try { return `<section class="card${openCards.has(d.id) ? ' open' : ''}" data-id="${d.id}">${d.card!(state.data.get(d.id), c)}</section>`; } catch (e) { console.warn(d.id, e); return ''; } })
    .join('');
  // Compared with what was last written: the browser rewrites SVG, so innerHTML never matches.
  if (cardsHtml !== html) $('#cards').innerHTML = cardsHtml = html;
}
$('#cards').addEventListener('click', (e) => {
  const title = (e.target as HTMLElement).closest('h4'), card = title?.closest<HTMLElement>('.card');
  if (card && matchMedia('(max-width: 700px)').matches && !(e.target as HTMLElement).closest('button')) {
    const id = card.dataset.id!;
    if (!openCards.delete(id)) openCards.add(id);
    renderCards(ctx());
    return;
  }
  if ((e.target as HTMLElement).dataset.act !== 'bubble-view') return;
  document.body.classList.add('panel-collapsed'); // the bubble needs the whole window; ☰ brings the panel back
  map.flyTo({ ...sideView(ctx().now), pitch: 0 });
});
const legendDate = (id: string) => {
  const i = infoFor(id);
  return i.state === 'old' ? `<div class="lg-when">from ${dateText(i.shown!, DATES[id].step)}</div>` : '';
};
function renderLegend() {
  if (state.body !== 'earth') {
    const b = currentBody();
    const when = state.time ? 'then' : 'now';
    const craftChip = state.planetCraft && craftData?.craft.length
      ? `<div class="legend-item"><b>Spacecraft</b><div class="chips"><span><i style="background:rgb(${CRAFT_RGB})"></i>point beneath it ${when}</span><span><i style="background:rgb(${CRAFT_RGB});border-radius:0;height:2px;width:12px"></i>hour before</span><span><i style="background:#fff;opacity:.5;border-radius:0;height:2px;width:12px"></i>hour after</span></div></div>`
      : '';
    const g = giantOf(b), giant = g ? (measure(b) ? measureLegend(measure(b)!, bodyTime(b!)) : '') + (state.fieldLines && g.magnet ? linesLegend(g) : '') + (state.moons && moonData?.body === b!.id && moonData.moons.length ? `<div class="legend-item"><b>Moons</b><div class="chips"><span><i style="background:rgb(${MOON_RGB})"></i>${state.view === 'globe' ? `in place ${when}` : `point beneath it ${when}`}</span></div></div>` : '') : '';
    const surfaceChip = (!g || ['mercury', 'moon', 'venus', 'mars'].includes(g.id)) && state.planetCraft && b && !b.sun && sitesAt(b.id, bodyTime(b)).length
      ? `<div class="legend-item"><b>On the surface</b><div class="chips"><span><i style="background:rgb(${KIND_RGB.lander});border:1.5px solid #fff"></i>lander working ${when}</span><span><i style="background:rgba(${KIND_RGB.lander},.6);border:1.5px solid #1e1400"></i>silent</span><span><i style="background:rgb(${KIND_RGB.rover})"></i>rover</span><span><i style="background:rgb(${TRAVERSE_RGB});border-radius:0;height:2px;width:12px"></i>drive so far</span><span><i style="background:rgb(255,95,95)"></i>impact</span></div></div>`
      : '';
    // Only what is on the map right now: a lightning storm may not be flashing, and some things need the Globe view.
    const shown = b ? extrasOn(b).filter((x) => (!x.globe || state.view === 'globe') && Object.values(drawExtra(b, x)).some((v) => !Array.isArray(v) || v.length)) : [];
    const extraChip = shown.length ? `<div class="legend-item"><b>Only on ${b!.id === 'moon' ? 'the Moon' : esc(b!.name)}</b><div class="chips">${shown.map((x) => x.legend).join('')}</div></div>` : '';
    $('#legend').innerHTML = giant + extraChip + craftChip + surfaceChip + (state.planetFeatures && b && landmarks(b).length
      ? `<div class="legend-item"><b>${esc(currentBody()!.name)}</b><div class="chips">${currentBody()!.sun
        ? '<span><i style="background:rgb(255,120,60)"></i>numbered active region (sunspot group)</span>'
        : '<span><i style="background:#0a0e16;border:1.5px solid #c8e6ff"></i>landmark</span>'}</div></div>`
      : '');
    return;
  }
  if (legendDrag) { legendStale = true; return; } // don't rebuild the list under a drag
  const on = (l: LayerDef) => state.enabled.has(l.id) && !state.status.get(l.id)?.note;
  // Unordered extras (wind particles draw above everything), then orderable layers top → bottom.
  const fixed = LAYERS.filter((l) => on(l) && l.legend && !isOrderable(l));
  const ordered = LAYERS.filter((l): l is OrderDef => on(l) && isOrderable(l)).sort((a, b) => rankOf(b.id) - rankOf(a.id));
  $('#legend').innerHTML =
    fixed.map((l) => `<div class="legend-item"><b>${l.name}</b>${legendDate(l.id)}${l.legend}</div>`).join('') +
    // Controls sit in an overlay over the item (shown on hover/focus), so the box never resizes.
    ordered.map((l) => `<div class="legend-item ordered" data-id="${l.id}">
      <b>${l.name}</b>${legendDate(l.id)}${l.legend ?? ''}
      <div class="lg-ctrl">
        <button class="grip" type="button" title="Drag to reorder (or focus and use the arrow keys)" aria-label="Reorder ${esc(l.name)}: arrow keys move it up or down">⠿</button>
        <input class="opacity" type="range" min="0" max="1" step="0.05" value="${layerOpacity(l)}" aria-label="${esc(l.name)} opacity" title="Opacity">
      </div></div>`).join('');
}
const layerOpacity = (l: OrderDef) => (l.kind === 'deck' ? state.opacity.get(l.id) ?? 1 : opacityOf(l));
let legendDrag: { item: HTMLElement; pointer: number } | null = null;
let legendStale = false;
const legendIds = () => [...document.querySelectorAll<HTMLElement>('#legend .legend-item.ordered')].map((e) => e.dataset.id!);
function commitLegendOrder(topToBottom: string[]) {
  state.order = applyVisibleOrder(state.order, topToBottom);
  applyOrder();
}
$('#legend').addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  if (!input.classList.contains('opacity')) return;
  const id = input.closest<HTMLElement>('.legend-item')!.dataset.id!;
  const v = +input.value;
  state.opacity.set(id, v);
  if (byId.get(id)?.kind === 'deck') rebuild(); else setMapOpacity(id, v);
  persist();
});
$('#legend').addEventListener('keydown', (e) => {
  const grip = (e.target as HTMLElement).closest<HTMLElement>('.grip');
  if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const id = grip.closest<HTMLElement>('.legend-item')!.dataset.id!;
  commitLegendOrder(nudge(legendIds(), id, e.key === 'ArrowUp' ? 1 : -1));
  renderLegend();
  document.querySelector<HTMLElement>(`#legend .legend-item[data-id="${id}"] .grip`)?.focus();
});
// Drag by the handle: the item moves through the list as you go and the map follows live.
$('#legend').addEventListener('pointerdown', (e) => {
  const grip = (e.target as HTMLElement).closest<HTMLElement>('.grip');
  if (!grip || e.button !== 0) return;
  e.preventDefault();
  const item = grip.closest<HTMLElement>('.legend-item')!;
  legendDrag = { item, pointer: e.pointerId };
  grip.setPointerCapture(e.pointerId);
  item.classList.add('dragging');
});
$('#legend').addEventListener('pointermove', (e) => {
  if (!legendDrag || e.pointerId !== legendDrag.pointer) return;
  const { item } = legendDrag;
  const box = $('#legend');
  const r = box.getBoundingClientRect();
  if (e.clientY < r.top + 20) box.scrollTop -= 8; else if (e.clientY > r.bottom - 20) box.scrollTop += 8;
  // Goes before the first other item whose middle is below the pointer (works for fast drags too).
  const others = [...box.querySelectorAll<HTMLElement>('.legend-item.ordered')].filter((o) => o !== item);
  const next = others.find((o) => { const b = o.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; }) ?? null;
  if (next !== item.nextElementSibling) {
    box.insertBefore(item, next); // null: to the end (ordered items come last in the legend)
    commitLegendOrder(legendIds());
  }
});
const endLegendDrag = (e: PointerEvent) => {
  if (!legendDrag || e.pointerId !== legendDrag.pointer) return;
  legendDrag.item.classList.remove('dragging');
  legendDrag = null;
  if (legendStale) { legendStale = false; renderLegend(); }
};
$('#legend').addEventListener('pointerup', endLegendDrag);
$('#legend').addEventListener('pointercancel', endLegendDrag);
function renderClock() {
  const d = new Date();
  $('#clock').textContent = d.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  // Error rows show their message inline so problems are visible without hovering.
  for (const [id, s] of state.status) {
    const p = document.querySelector(`.layer[data-id="${id}"] .more p`);
    if (!p) continue;
    if (!s.error) { p.querySelector('.errmsg')?.remove(); continue; }
    if (!p.querySelector('.errmsg')) p.insertAdjacentHTML('afterbegin', `<span class="errmsg"></span>`);
    p.querySelector('.errmsg')!.textContent = `⚠ ${s.error} — `;
  }
  if (state.time) renderViewLabel(); else renderTimeLabel();
}
/** Fill the aircraft card from the relay's identity tables: first seen and every callsign used. */
async function loadAircraftDetails(icao24: string) {
  try {
    const d = await json<any>(`/api/aircraft-id?icao24=${icao24}`);
    const el = document.getElementById('aircraft-details');
    if (!el || state.selection?.id !== icao24) return;
    if (d.unknown) { el.textContent = 'Not in our records yet.'; return; }
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    el.className = 'vessel-details';
    el.innerHTML = `<div><span class="dim">ICAO address</span> ${esc(d.icao24)}</div>` +
      (d.country ? `<div><span class="dim">Registered</span> ${esc(d.country)}</div>` : '') +
      `<div><span class="dim">First seen here</span> ${day(d.firstSeen)}</div>` +
      (d.callsigns?.length ? `<div><span class="dim">Callsigns</span> ${d.callsigns.slice(0, 6).map((c: any) => `${esc(c.callsign)} <span class="dim">(${day(c.lastSeen)})</span>`).join(', ')}${d.callsigns.length > 6 ? ` +${d.callsigns.length - 6} more` : ''}</div>` : '');
  } catch (err: any) {
    const el = document.getElementById('aircraft-details');
    if (el) el.textContent = `History unavailable (${err.message})`;
  }
}
let flightAsked = '';
/** Type, owner and usual route of the clicked aircraft, and its route on the map. */
async function loadFlight(p: any[]) {
  const ask = `icao24=${p[0]}&callsign=${encodeURIComponent((p[1] ?? '').trim())}`;
  const f = await json<Flight>(`/api/flight?${ask}&lon=${p[3]}&lat=${p[4]}`).catch(() => null); // extras: the card stands without them
  const el = document.getElementById('flight-details');
  if (!f || !el || state.selection?.id !== p[0]) return;
  el.innerHTML = flightCard(f);
  setFlight(f);
  if (flightAsked !== ask) { flightAsked = ask; rebuild(); atlas.redraw(); }
}
let trailAsked = '';
async function loadShipTrail(mmsi: number) {
  const t = await json<ShipTrail>(`/api/ship-trail?mmsi=${mmsi}${state.time ? `&time=${state.time.toISOString()}` : ''}`).catch(() => null);
  const el = document.getElementById('ship-trail');
  if (!t || !el || state.selection?.id !== mmsi) return;
  el.textContent = trailText(t);
  setShipTrail(t);
  const what = `${mmsi} ${t.pieces.map((p) => p.length)} ${state.time?.getTime() ?? ''}`;
  if (trailAsked !== what) { trailAsked = what; rebuild(); atlas.redraw(); }
}
/** Fill the ship card with identity details from the relay (its AIS static data + Global Fishing Watch). */
async function loadVesselDetails(mmsi: string) {
  try {
    const d = await json<any>(`/api/vessel?mmsi=${mmsi}`);
    const el = document.getElementById('vessel-details');
    if (!el || state.selection?.id?.toString() !== mmsi) return;
    const a = d.ais ?? {}, g = d.gfw?.found ? d.gfw : null;
    const rows: [string, string | null | undefined][] = [
      ['Type', a.typeLabel ?? (g?.vesselClass ? `${g.vesselClass.replace(/_/g, ' ')} (GFW estimate)` : null)],
      ['Flag', g?.flag ? `${d.flag?.country ?? ''} (${g.flag})`.trim() : d.flag?.country],
      ['IMO', a.imo ?? g?.imo], ['Call sign', a.callsign ?? g?.callsign],
      ['Size', a.length ? `${a.length} × ${a.beam ?? '?'} m` : g?.registry?.lengthM ? `${g.registry.lengthM} m long` : null],
      ['Draught', a.draught ? `${a.draught} m` : null], ['Destination', a.destination],
      ['Owner', g?.owner], ['Built', g?.registry?.builtYear],
      ['Seen by GFW', g?.firstSeen ? `${g.firstSeen.slice(0, 10)} → ${g.lastSeen?.slice(0, 10) ?? 'now'}` : null],
      ['First seen here', a.firstSeen ? new Date(a.firstSeen).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null],
    ];
    el.className = 'vessel-details';
    el.innerHTML = rows.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<div><span class="dim">${k}</span> ${esc(String(v))}</div>`).join('') +
      (d.changes?.length ? `<div class="small" style="margin-top:4px"><span class="dim">Identity changes</span>${d.changes.slice(0, 5).map((c: any) =>
        `<div>${new Date(c.t).toISOString().slice(0, 10)} · ${esc(c.field)}: ${esc(c.old ?? '—')} → ${esc(c.new ?? '—')}</div>`).join('')}</div>` : '') +
      (!d.gfwEnabled ? '<div class="dim small">Add GFW_TOKEN for registry and history details.</div>' : d.gfw && !d.gfw.found ? '<div class="dim small">Not in Global Fishing Watch’s registry.</div>' : '');
  } catch (err: any) {
    const el = document.getElementById('vessel-details');
    if (el) el.textContent = `Details unavailable (${err.message})`;
  }
}
function renderSelection() {
  const box = $('#selection');
  const sel = state.selection;
  if (sel?.layer !== 'radio') stopRadio(); // its stop button goes with the card
  if (!sel) { box.hidden = true; return; }
  const data: any = state.data.get(sel.layer);
  let html = '';
  let links: [string, string][] = [];
  if (sel.layer === 'aircraft') {
    const p = data?.rows.find((r: any) => r[0] === sel.id);
    if (p) {
      html = tooltip('aircraft', p, data)! + '<div id="flight-details" class="vessel-details"></div><div id="aircraft-details" class="dim small">Looking up history…</div>';
      loadAircraftDetails(p[0]);
      loadFlight(p);
      links = [['ADS-B Exchange', `https://globe.adsbexchange.com/?icao=${p[0]}`]];
      if (p[1]) links.push(['FlightAware', `https://www.flightaware.com/live/flight/${encodeURIComponent(p[1])}`]);
    }
  } else if (sel.layer === 'ships') {
    const s = data?.rows.find((r: any) => r[0] === sel.id);
    if (s) {
      html = tooltip('ships', s, data)!.replace(' · click for details', '') + '<div id="vessel-details" class="dim small">Looking up vessel…</div><div id="ship-trail" class="dim small"></div>';
      links = [['MarineTraffic', `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${s[0]}`]];
      loadVesselDetails(String(s[0]));
      loadShipTrail(s[0]);
    }
  } else if (sel.layer === 'tags') {
    const a = data?.animals.find((x: any) => x.id === sel.id);
    if (a) { html = tagCard(a, state.time?.getTime() ?? null); links = tagLinks(a); }
  } else if (sel.layer === 'radio') {
    const r = data?.rows.find((x: any) => x.id === sel.id);
    if (r) html = radioCard(r);
  } else if (sel.layer.startsWith('sat-')) {
    const r = data?.recs.find((x: any) => x.norad === sel.id);
    if (r) { html = `<b>${r.name}</b><br><span class="dim">NORAD ${r.norad} · white line = next 100 min</span>`; links = [['N2YO', `https://www.n2yo.com/satellite/?s=${r.norad}`]]; }
  }
  box.hidden = !html;
  box.innerHTML = `${html}<div class="links">${links.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener">${n} ↗</a>`).join('')}</div><button class="close" aria-label="Clear selection">×</button>`;
  box.querySelector('.close')!.addEventListener('click', () => ctx().select('', null));
}

$('#selection').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (b?.dataset.act === 'radio') toggleRadio(b.dataset.url!, () => { const top = document.querySelector('.radio')?.scrollTop ?? 0; renderSelection(); const list = document.querySelector('.radio'); if (list) list.scrollTop = top; });
  else if (b?.dataset.act === 'go') {
    const center: [number, number] = [+b.dataset.lon!, +b.dataset.lat!];
    // Land in the part of the map the card doesn't cover: below it on phones, right of it otherwise.
    const phone = window.innerWidth <= 700;
    if (phone) document.body.classList.add('panel-collapsed');
    const card = $('#selection').getBoundingClientRect();
    const offset: [number, number] = phone ? [0, card.bottom / 2 - 40] : [Math.min(card.right, window.innerWidth - 300) / 2, 0];
    map.flyTo({ center, zoom: Math.max(map.getZoom(), 4), offset });
  } else if (b?.dataset.act === 'time') setTime(new Date(+b.dataset.t!));
});

// ------------------------------------------------------------------ data dates
// A timeline of what every layer that is on has data for. Clicking a bar goes there.
const SPANS: Record<string, [label: string, days: number]> = { month: ['30 days', 30], year: ['1 year', 365], decade: ['10 years', 3653], all: ['All', 0] };
let datesOpen = false, datesSpan = 'month', datesFrame = 0;
const datesBox = $('#dates');
/** The stretch of time drawn: up to now, or around the selected time when that is further back. */
function datesWindow(ids: string[]): [number, number] {
  const now = Date.now(), t = selectedMs() ?? now, days = SPANS[datesSpan][1];
  if (!days) return [Math.min(t, ...ids.map((id) => rangesOf(id, remote, now)?.[0][0] ?? now)), now];
  const span = days * 86400_000;
  return t >= now - span ? [now - span, now] : [t - span / 2, t + span / 2];
}
function scheduleDates() {
  if (!datesFrame) datesFrame = requestAnimationFrame(() => { datesFrame = 0; renderDates(); });
}
function renderDates() {
  const timed = LAYERS.filter((l) => state.enabled.has(l.id));
  const ids = timed.map((l) => l.id).filter((id) => infoFor(id).state !== 'timeless')
    .sort((x, y) => +(infoFor(x).state === 'current') - +(infoFor(y).state === 'current')); // what needs attention first
  const off = ids.filter((id) => infoFor(id).state !== 'current').length;
  $('#dates-sum').textContent = off ? `${off} not from ${state.time ? 'this time' : 'today'}` : ids.length ? 'all current' : '';
  $('#dates-sum').classList.toggle('off', off > 0);
  $('#dates-btn').setAttribute('aria-expanded', String(datesOpen));
  datesBox.hidden = !datesOpen || state.body !== 'earth';
  if (datesBox.hidden) return;
  const now = Date.now(), t = selectedMs() ?? now, [a, b] = datesWindow(ids);
  const pct = (x: number) => Math.max(0, Math.min(100, ((x - a) / (b - a)) * 100));
  const rows = ids.map((id) => {
    const i = infoFor(id), s = state.status.get(id);
    let lastEnd = -1;
    const bars = (i.ranges ?? []).filter(([x, y]) => y > a && x < b).map(([x, y]) => {
      const l = Math.max(pct(x), lastEnd), w = Math.max(pct(y) - l, 0.4);
      lastEnd = l + w;
      return `<i style="left:${Math.min(l, 99.6).toFixed(2)}%;width:${Math.min(w, 100 - Math.min(l, 99.6)).toFixed(2)}%"></i>`;
    }).join('');
    const note = s?.error ? 'Couldn’t load.' : s?.loading ? 'Loading…' : whenHtml(id);
    return `<div class="dt-row ${i.state}" data-id="${id}"><div class="dt-head"><b>${esc(byId.get(id)!.name)}</b><span class="dim">${rangeText(id, i.ranges, now) || 'dates not known'}</span></div>
      <div class="dt-bar" title="Click to go to that time">${bars}<u style="left:${pct(t)}%"></u></div>
      ${note ? `<div class="dt-note">${note}</div>` : ''}</div>`;
  }).join('');
  const same = timed.filter((l) => infoFor(l.id).state === 'timeless').map((l) => esc(l.name));
  const label = (x: number) => dateText(x, b - a > 20 * 365 * 86400_000 ? 'month' : 'day');
  const html = `<header><h4>Data dates</h4>
      <div class="seg" role="group" aria-label="Timeline length">${Object.entries(SPANS).map(([k, [l]]) => `<button data-span="${k}" aria-pressed="${k === datesSpan}">${l}</button>`).join('')}</div>
      <button class="icon" data-act="close-dates" aria-label="Close">×</button></header>
    <div class="dt-axis dim"><span>${label(a)}</span><span>${Math.abs(b - now) < 60_000 ? 'now' : label(b)}</span></div>
    <div class="dt-rows">${rows || '<p class="hint">No dated layers are on.</p>'}
    ${same.length ? `<p class="hint">Same at any time: ${same.join(', ')}.</p>` : ''}</div>`;
  const top = datesBox.querySelector('.dt-rows')?.scrollTop ?? 0;
  datesBox.innerHTML = html;
  datesBox.querySelector('.dt-rows')!.scrollTop = top;
}
$('#dates-btn').addEventListener('click', () => { datesOpen = !datesOpen; if (datesOpen) loadCoverage(); renderDates(); });
datesBox.addEventListener('click', (e) => {
  const el = e.target as HTMLElement, span = el.closest<HTMLElement>('[data-span]')?.dataset.span, bar = el.closest<HTMLElement>('.dt-bar');
  if (span) { datesSpan = span; renderDates(); }
  else if (el.closest('[data-act=close-dates]')) { datesOpen = false; renderDates(); }
  else if (bar) {
    const id = bar.closest<HTMLElement>('.dt-row')!.dataset.id!, ranges = rangesOf(id, remote, Date.now());
    const [a, b] = datesWindow([...datesBox.querySelectorAll<HTMLElement>('.dt-row')].map((r) => r.dataset.id!)), r = bar.getBoundingClientRect();
    const t = nearestTime(ranges ?? [], a + ((e.clientX - r.left) / r.width) * (b - a), !!DATES[id].step);
    if (t != null) setTime(new Date(t));
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && datesOpen) { datesOpen = false; renderDates(); } });
for (const box of [panel, datesBox, info, $('#planet-panel')]) box.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).dataset.act === 'giant-side') {
    const b = currentBody(), sun = b && moonData?.body === b.id ? craftAt(moonData.sun, bodyTime(b)) : null;
    document.body.classList.add('panel-collapsed'); // it needs the whole window; ☰ brings the panel back
    if (sun) map.flyTo({ center: [((sun[0] + (giantOf(b)?.sideTurn ?? 90) + 540) % 360) - 180, 0], zoom: giantOf(b)?.sideZoom ?? -2, bearing: sun[1], pitch: 0 }); // the sun straight to the left
    return;
  }
  const fly = (e.target as HTMLElement).dataset.fly?.split(',').map(Number);
  if (fly) { map.flyTo({ center: [fly[0], fly[1]], zoom: fly[2], duration: 2500 }); atlas.lookAt(fly[0], fly[1]); return; }
  const { jump: t, measure: show } = (e.target as HTMLElement).closest<HTMLElement>('[data-jump]')?.dataset ?? {};
  if (show) document.querySelector<HTMLInputElement>(`#planet-panel input[name=jm][value="${show}"]:not(:checked)`)?.click(); // "see that storm" needs its map
  if (t) setTime(t === 'live' ? null : new Date(+t));
});

// View + date controls
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
  b.addEventListener('click', () => { state.view = b.dataset.view as View; applyView(); persist(); }));
const projSel = $<HTMLSelectElement>('#proj');
projSel.innerHTML = Object.entries(PROJECTIONS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
projSel.value = state.atlasProj;
projSel.addEventListener('change', () => { state.atlasProj = projSel.value; atlas.setProjection(projSel.value); persist(); });


// ------------------------------------------------------------------ other worlds
const PLANET_GRID = gridLines(30);
const PLANET_GRID_LABELS = gridLabels(30);
/** On the Sun, west is the side to the right as seen from Earth: the way it turns, opposite to a map of Earth. */
const SUN_GRID_LABELS = PLANET_GRID_LABELS.map((l) => ({ ...l, text: l.text.replace(/[EW]$/, (c) => (c === 'E' ? 'W' : 'E')) }));
const gridLabelsOf = (b: Body) => (b.sun ? SUN_GRID_LABELS : PLANET_GRID_LABELS);
/** Spacecraft positions for the current world (JPL Horizons via the relay). */
let craftData: { body: string; craft: Craft[] } | null = null;
let craftTimer = 0;
let craftNote = '';
let craftToken = 0;
/** The moment other worlds are shown at (the time control, or now). Base maps don't change with it. */
const bodyTime = (_b: Body) => (state.time ?? new Date()).getTime();
/** Load positions for the moment shown, dropping any from another world or time; live ones refresh. */
function startCraft(b: Body) {
  clearInterval(craftTimer);
  craftData = null;
  loadMoons(b);
  setPlanetLabels(b);
  loadCraft(b);
  loadTraverses(b);
  if (!state.time) craftTimer = window.setInterval(() => { loadCraft(b); loadMoons(b); followMeasure(b); }, 10 * 60_000);
}
/** Wait before asking a source that failed again: 20 s, then twice as long each time, up to 10 min. */
const retryIn = (tries: number) => Math.min(20_000 * 2 ** tries, 600_000);
// ---- moons of the planets with measurements, and the sun's direction, around the moment shown
const MOON_RGB: [number, number, number] = [235, 225, 200];
let moonData: MoonData | null = null;
let moonNote = '';
let moonToken = 0;
async function loadMoons(b: Body, tries = 0) {
  const token = ++moonToken, t = bodyTime(b);
  const covers = (d: MoonData | null) => !!d && d.body === b.id && t >= d.sun[0][0] && t <= d.sun[d.sun.length - 1][0];
  if (!giantOf(b)) { moonData = null; moonsChanged(b); return; }
  if (covers(moonData)) { moonsChanged(b); return; } // the same six hours
  const own = giantOf(b)!.sunTrack;
  if (own) { moonData = { body: b.id, moons: [], sun: own(t) }; moonNote = ''; moonsChanged(b); renderLegend(); rebuild(); return; } // no moons to ask about
  moonData = null;
  moonNote = 'Loading moons and sunlight…';
  moonsChanged(b);
  try {
    const d = await json<MoonData>(`/api/moons?body=${b.id}${state.time ? `&time=${state.time.toISOString()}` : ''}`);
    if (token !== moonToken || state.body !== b.id) return;
    moonData = d;
    moonNote = '';
  } catch (err: any) {
    if (token !== moonToken || state.body !== b.id) return;
    console.warn('moons:', err);
    moonNote = 'The moons’ places and the sun’s direction aren’t available right now: JPL Horizons didn’t answer. Trying again shortly.';
    setTimeout(() => { if (token === moonToken && state.body === b.id) loadMoons(b, tries + 1); }, retryIn(tries));
  }
  moonsChanged(b);
  renderLegend();
  rebuild();
}
const fmtLatLon = (lat: number, lon: number) => `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
function moonsChanged(b: Body) {
  setPlanetNight(b);
  setPlanetLabels(b);
  renderSunNote(b);
  atlas.redraw();
}
const sunlightNow = (b: Body) => {
  const g = giantOf(b);
  return g && moonData?.body === b.id ? sunlight(moonData.sun, bodyTime(b), g.flat) : null;
};
/** Is a moon of the shown planet in its shadow at the selected time? */
function inShadow(m: MoonNow): boolean {
  const b = currentBody(), g = giantOf(b), sun = b && moonData?.body === b.id ? craftAt(moonData.sun, bodyTime(b)) : null;
  return !!g && !!sun && eclipsed(m, [sun[0], sun[1]], g.radiusKm, g.flat);
}
const moonsNow = (b: Body): MoonNow[] => (state.moons && moonData?.body === b.id ? moonsAt(moonData, bodyTime(b)) : []);
/** How far the field has turned from where its model has it, in whole degrees: its pictures are redrawn when this changes. */
const turnNow = (b: Body) => Math.round(giantOf(b)?.turn?.(bodyTime(b)) ?? 0);
let turned: { key: string; lines: GiantLine[] } | null = null;
function fieldLinesNow(b: Body, g: World): GiantLine[] {
  if (!g.magnet) return [];
  if (!g.turn) return g.magnet.lines();
  const key = `${b.id}:${turnNow(b)}`;
  if (turned?.key !== key) turned = { key, lines: turnLines(g.magnet.lines(), turnNow(b)) };
  return turned.lines;
}
// ---- what only one giant planet has
const extrasOn = (b: Body): Extra[] => (giantOf(b)?.extras ?? []).filter((x) => state.extras[`${b.id}-${x.id}`] ?? x.on);
/** Everything switched on, put together, around the moment shown. */
/** What an extra draws right now. */
function drawExtra(b: Body, x: Extra): Drawing {
  const d = moonData?.body === b.id ? moonData : null, at = d ? craftAt(d.sun, bodyTime(b)) : null;
  return x.draw(bodyTime(b), at ? [at[0], at[1]] : null, d ? moonsAt(d, bodyTime(b)) : []);
}
function extrasNow(b: Body): Required<Omit<Drawing, 'fog'>> & { fogs: Fog[] } {
  const all = extrasOn(b).map((x) => drawExtra(b, x));
  return { ground: all.flatMap((d) => d.ground ?? []), dots: all.flatMap((d) => d.dots ?? []), labels: all.flatMap((d) => d.labels ?? []), space: all.flatMap((d) => d.space ?? []), fogs: all.flatMap((d) => d.fog ?? []) };
}
const fogParts = new Map<string, { id: string; image: HTMLCanvasElement; mesh: ReturnType<typeof ringMesh> }[]>();
/** A flat sheet along the equator and four standing slices. */
function fogSheets(id: string, f: Fog) {
  if (!fogParts.has(id)) {
    const slice = paintFog(f);
    fogParts.set(id, [{ id: 'flat', image: paintRings({ inner: f.inner, outer: f.outer, steps: 512, rgba: (r) => f.rgba(r, 0) }), mesh: ringMesh(f.inner, f.outer) },
      ...[0, 90, 180, -90].map((lon) => ({ id: String(lon), image: slice, mesh: sliceMesh(lon, f.inner, f.outer, f.lat) }))]);
  }
  return fogParts.get(id)!;
}
function renderExtraNotes(b: Body) {
  for (const x of extrasOn(b)) { const el = document.getElementById(`extra-${x.id}`); if (el) el.innerHTML = extraNote(x, b); }
}
const extraNote = (x: Extra, b: Body) => `${x.globe && state.view !== 'globe' ? 'Drawn in Globe view. ' : ''}${x.note(bodyTime(b))}${x.side && state.view === 'globe' ? ' <button class="link" data-act="giant-side">See it from the side</button>' : ''}`;
function renderSunNote(b: Body) {
  renderExtraNotes(b);
  const el = document.getElementById('sun-note'), s = sunlightNow(b);
  if (el) el.textContent = s ? sunNote(s) : moonNote;
}
/** Shade the night side, under any measurement so its colors stay true. The Atlas shades itself from the same direction. */
function setPlanetNight(b: Body) {
  const s = state.planetNight ? sunlightNow(b) : null;
  atlas.night = s ? () => s.night : null;
  if (!styleReady) return;
  const drop = () => { if (map.getLayer('planet-night')) map.removeLayer('planet-night'); if (map.getSource('planet-night')) map.removeSource('planet-night'); };
  if (!s || !map.getLayer('planet')) { drop(); return; }
  const n = 256, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!, img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    const lat = mercLat((y + 0.5) / n);
    for (let x = 0; x < n; x++) img.data.set([0, 2, 14, Math.round(150 * darkness(s.night, ((x + 0.5) / n) * 360 - 180, lat))], (y * n + x) * 4);
  }
  g.putImageData(img, 0, 0);
  const url = c.toDataURL('image/png'), coordinates: [[number, number], [number, number], [number, number], [number, number]] = [[-180, MERC_LAT], [180, MERC_LAT], [180, -MERC_LAT], [-180, -MERC_LAT]];
  const src = map.getSource('planet-night') as maplibregl.ImageSource | undefined;
  if (src) src.updateImage({ url, coordinates });
  else {
    map.addSource('planet-night', { type: 'image', url, coordinates });
    const ids = map.getStyle().layers.map((l) => l.id);
    map.addLayer({ id: 'planet-night', type: 'raster', source: 'planet-night', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, aboveBase(ids));
  }
}
/** Rover drive histories (NASA MMGIS waypoints via the relay), loaded once per session. */
const traverses = new Map<string, TraverseRow[] | 'loading' | 'error'>();
function loadTraverses(b: Body) {
  for (const m of MISSIONS) {
    if (!m.traverse || !m.sites?.some((x) => x.body === b.id) || (traverses.get(m.traverse) ?? 'error') !== 'error') continue; // one that failed is asked for again
    const rover = m.traverse;
    traverses.set(rover, 'loading');
    json<{ rows: TraverseRow[] }>(`/api/traverse?rover=${rover}`)
      .then((d) => traverses.set(rover, d.rows))
      .catch(() => traverses.set(rover, 'error'))
      .finally(() => { const cur = currentBody(); if (cur?.id === b.id) { setPlanetLabels(cur); renderCraftList(cur); atlas.redraw(); rebuild(); } });
  }
}
async function loadCraft(b: Body, tries = 0) {
  const token = ++craftToken; // a newer request (another world or time) wins
  craftNote = 'Loading spacecraft positions…';
  renderCraftList(b);
  try {
    const q = state.time ? `&time=${state.time.toISOString()}` : '';
    const d = await json<any>(`/api/craft?body=${b.id}${q}`);
    if (token !== craftToken || state.body !== b.id) return;
    craftData = d;
    craftNote = '';
  } catch (err: any) {
    if (token !== craftToken || state.body !== b.id) return;
    craftData = null;
    console.warn(err);
    craftNote = 'Spacecraft positions aren’t available right now: JPL Horizons didn’t answer. Trying again shortly.';
    setTimeout(() => { if (token === craftToken && state.body === b.id) loadCraft(b, tries + 1); }, retryIn(tries));
  }
  setPlanetLabels(b);
  renderCraftList(b);
  renderLegend();
  rebuild();
}
function renderCraftList(b: Body) {
  const el = document.getElementById('craft-list');
  if (!el) return;
  if (craftNote) { el.textContent = craftNote; return; }
  if (!craftData || craftData.body !== b.id) { el.textContent = ''; return; }
  const t = bodyTime(b);
  const dot = (rgb: number[]) => `<span class="cdot" style="background:rgb(${rgb})"></span>`;
  const row = (rgb: number[], name: string, status: string, title = '') => `<div title="${esc(title)}">${dot(rgb)}<b>${esc(name)}</b> <span class="dim">${status}</span></div>`;
  const rows: string[] = [];
  // Fixed viewpoints (Earth, the Sun's observatories) and everything with a trajectory.
  for (const c of craftData.craft) {
    if (c.mission) continue;
    const at = c.track ? craftAt(c.track, t) : null;
    rows.push(row(CRAFT_RGB, c.name, at ? fmtDistance(at[2]) : esc(c.error ?? 'no position')));
  }
  const PERIOD: Record<string, string> = { orbit: 'in orbit', flyby: 'flying past', cruise: 'on the way / far away', descent: 'descending' };
  for (const { mission: m, period } of presentAt(b.id, t)) {
    const c = craftData.craft.find((x) => x.mission === m.id);
    const at = c?.track ? craftAt(c.track, t) : null;
    const status = at ? fmtDistance(at[2]) : m.horizons ? esc(c?.error ? 'no position at this time' : 'no position') : 'no trajectory on record';
    rows.push(row(KIND_RGB[m.kind], m.name, `${PERIOD[period.kind]}${period.label ? ` (${esc(period.label)})` : ''} · ${status}`, m.note));
  }
  for (const s of surfaceSites(b).filter((x) => x.active && x.site.kind !== 'entry')) {
    rows.push(row(KIND_RGB[s.mission.kind], s.name, `on the surface${s.km != null ? ` · ${s.km.toFixed(1)} km driven` : ''}`, s.mission.note));
  }
  el.innerHTML = rows.join('') || '<div class="dim">No spacecraft here at this time.</div>';
}
/** Scale bar in the current world's own kilometers (MapLibre's assumes Earth). */
const bodyScale = document.createElement('div');
bodyScale.className = 'maplibregl-ctrl maplibregl-ctrl-scale body-scale';
function updateBodyScale() {
  const b = currentBody();
  if (!b) { bodyScale.hidden = true; return; }
  if (!bodyScale.isConnected) document.querySelector('.maplibregl-ctrl-top-right')?.appendChild(bodyScale);
  const R = RADIUS_KM[b.id] ?? 1000;
  let kmPerPx: number | null = null;
  if (state.view === 'atlas') kmPerPx = (atlas.degPerPx() * Math.PI / 180) * R;
  else {
    // Distance across 100 px at the middle of the map, on this world's sphere.
    const c = map.getContainer(), y = c.clientHeight / 2, x = c.clientWidth / 2;
    const a = map.unproject([x - 50, y]), z = map.unproject([x + 50, y]);
    const ang = angleBetween([a.lng, a.lat], [z.lng, z.lat]);
    if (ang > 0 && ang < Math.PI) kmPerPx = (ang * R) / 100;
  }
  bodyScale.hidden = !kmPerPx;
  if (!kmPerPx) return;
  const s = scaleBar(kmPerPx, 100);
  bodyScale.style.width = `${Math.round(s.px)}px`;
  bodyScale.textContent = s.label;
  bodyScale.title = `${b.name}: radius ${R.toLocaleString('en-US')} km (${(R / EARTH_RADIUS_KM).toFixed(R < 100 ? 4 : 2)} × Earth)`;
}
map.on('move', updateBodyScale);

/** Earth style layers hidden while another world is shown, with their previous visibility. */
const hiddenEarth = new Map<string, string>();
let textureToken = 0;
const currentBody = (): Body | null => (state.body === 'earth' ? null : bodyById(state.body) ?? null);
const planetLayerId = (b: Body) => (b.layers.some((l) => l.id === state.planetLayer[b.id]) ? state.planetLayer[b.id] : b.defaultLayer ?? b.layers[0].id);
const featureColor = (kind: string): [number, number, number] => (kind === 'landing' ? [255, 200, 70] : kind === 'region' ? [255, 120, 60] : [200, 230, 255]);

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const CRAFT_RGB: [number, number, number] = [90, 220, 255];
/** Spacecraft over the current world at the moment shown, grouped where they overlap. */
function craftMarkers(b: Body) {
  if (!craftData || craftData.body !== b.id) return [];
  const t = bodyTime(b);
  const pts = craftData.craft.flatMap((c) => {
    const at = c.track ? craftAt(c.track, t) : null;
    return at ? [{ lon: at[0], lat: at[1], altKm: at[2], name: c.name, craft: c }] : [];
  });
  return groupNearby(pts, 1.5);
}

/** Landers, rovers and impact sites reached by the moment shown; rovers at their position then. */
function surfaceSites(b: Body) {
  const t = bodyTime(b);
  return sitesAt(b.id, t).map(({ mission, site, active }) => {
    const rows = mission.traverse ? traverses.get(mission.traverse) : undefined;
    const tr = Array.isArray(rows) ? traverseAt(rows, Math.min(t, Date.parse(site.end ?? '9999-01-01'))) : null;
    const [lon, lat] = tr?.at ?? [site.lon, site.lat];
    return { lon, lat, name: site.label ?? mission.name, mission, site, active, km: tr?.km ?? null, path: tr?.path ?? null };
  });
}
const siteColor = (s: { site: { kind: string }; active: boolean; mission: { kind: keyof typeof KIND_RGB } }): RGBA =>
  (s.site.kind === 'impact' ? [255, 95, 95, 200] : [...KIND_RGB[s.mission.kind], s.active ? 255 : 150]);
const TRAVERSE_RGB: [number, number, number] = [255, 150, 60];

/** Spacecraft ground tracks at the moment shown, for both renderers. */
function craftPaths(b: Body) {
  if (!state.planetCraft || craftData?.body !== b.id) return [];
  const t = bodyTime(b);
  return craftData.craft.flatMap((c) => {
    if (!c.track?.length) return [];
    const { past, future } = trackPaths(c.track, t);
    return [...past.map((path) => ({ path, past: true })), ...future.map((path) => ({ path, past: false }))];
  });
}
const gridColor = (main: boolean): RGBA => (main ? [255, 255, 255, 120] : [255, 255, 255, 45]);
const trackColor = (past: boolean): RGBA => (past ? [...CRAFT_RGB, 200] : [255, 255, 255, 90]);
/** The same grid and tracks for the Atlas view (labels go through setPlanetLabels). */
function planetAtlasSets(): PointSet[] {
  const b = currentBody();
  if (!b) return [];
  const points = () => [];
  const sets: PointSet[] = [];
  if (state.planetGrid) {
    sets.push({ id: 'planet-grid', version: '1', points,
      lines: () => PLANET_GRID.map((l) => ({ coords: l.path, color: gridColor(l.main), width: l.main ? 1.4 : 0.8 })) });
  }
  const g = giantOf(b);
  if (g && state.fieldLines) {
    sets.push({ id: 'planet-field', version: `${b.id}:${turnNow(b)}`, points,
      lines: () => fieldLinesNow(b, g).flatMap((l) => l.ground.map((coords) => ({ coords, color: [...l.color, 150] as RGBA, width: 1 }))) });
  }
  const { ground: extra, dots } = extrasNow(b);
  if (extra.length || dots.length) {
    sets.push({ id: 'planet-extra', version: `${b.id}:${bodyTime(b)}:${extra.length}:${extra[0]?.path[0]}`, points: () => dots.map((d) => ({ lon: d.lon, lat: d.lat, color: d.color, size: d.radius })),
      lines: () => extra.map((l) => ({ coords: l.path, color: l.color, width: l.width * 0.8 })) });
  }
  if (state.planetCraft) {
    const paths = surfaceSites(b).filter((s) => s.path && s.path.length > 1);
    if (paths.length) sets.push({ id: 'planet-traverse', version: `${traverses.size}:${bodyTime(b)}`, points,
      lines: () => paths.map((s) => ({ coords: s.path!, color: [...TRAVERSE_RGB, 230] as RGBA, width: 2 })) });
  }
  if (state.planetCraft && craftData?.body === b.id) {
    sets.push({ id: 'planet-craft', version: `${dataVersion(craftData)}:${Math.floor(bodyTime(b) / 20_000)}`, points,
      lines: () => craftPaths(b).map((l) => ({ coords: l.path, color: trackColor(l.past), width: 1.6 })) });
  }
  return sets;
}

function planetDeckLayers() {
  const b = currentBody();
  if (!b) return [];
  // On the globe, deck draws far-side points too; keep only what faces the camera.
  const tr = (map as any).transform;
  const globe = state.view === 'globe' && map.getProjection()?.type === 'globe' && tr?.isLocationOccluded;
  const facing = <T extends { lon: number; lat: number }>(arr: T[]) =>
    (globe ? arr.filter((f) => !tr.isLocationOccluded(new maplibregl.LngLat(f.lon, f.lat))) : arr);
  const out: any[] = [];
  // The Sun's image as a flat sheet through its center (Globe view only: a sheet in 3D has no
  // meaning on a flat map), showing the corona and prominences beyond the limb.
  if (b.sun && sunPlane && state.view === 'globe') {
    out.push(new MeshBitmapLayer({ id: 'sun-plane', image: sunPlane.image, mesh: sunPlane.mesh, bounds: sunPlane.bounds as any,
      // Seen from either side (the globe leaves back-face culling on); never hides what's behind it.
      parameters: { depthWriteEnabled: false, cullMode: 'none' } as any }));
  }
  // Orientation: 30° grid, brighter equator and prime meridian, labelled; poles marked.
  if (state.planetGrid) {
    out.push(
      new PathLayer({
        id: 'planet-grid', data: PLANET_GRID, getPath: (d: any) => d.path, widthUnits: 'pixels',
        getWidth: (d: any) => (d.main ? 1.4 : 0.8), getColor: (d: any) => gridColor(d.main),
      }),
      new TextLayer({
        id: 'planet-grid-labels', data: facing(gridLabelsOf(b)),
        getPosition: (d: any) => [d.lon, d.lat], getText: (d: any) => d.text, getSize: 10,
        getColor: [220, 230, 245, 170], getPixelOffset: [3, -7], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 3.5, outlineColor: [0, 0, 0, 180], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT,
      }),
    );
  }
  const g = giantOf(b);
  // Rings lie in the plane of the equator, out in space: only the Globe view has room for them.
  if (g?.rings && state.rings && globe) {
    const { sheet, circles } = g.rings, s = sheet && ringSheet(g.id, sheet);
    out.push(s
      ? new MeshBitmapLayer({ id: `planet-rings:${g.id}`, image: s.image, mesh: s.mesh, bounds: s.bounds as any, extensions: FAR, parameters: IN_SPACE as any })
      : new PathLayer<NonNullable<typeof circles>[number]>({ id: `planet-rings:${g.id}`, data: circles, getPath: (c) => ringCircle(c.r).flat(), getColor: (c) => c.color, getWidth: 1.4, ...SPACE_LINE }));
  }
  const extra = extrasNow(b), m = measure(b);
  // The colored map's tiles stop at 85°; without these the globe would stretch their last row to the poles.
  if (globe && m && measureShown === measureKey(b, m)) out.unshift(...POLE_CAPS.map(({ id, mesh }) => new MeshBitmapLayer({ id: `planet-measure-${id}`, image: measureImage(b, m), mesh, bounds: [[0, 0], [0, 1], [1, 1], [1, 0]] as any, opacity: state.measureOpacity, parameters: { cullMode: 'back' } as any }))); // culled: the far pole must not show through
  if (globe) {
    for (const f of extra.fogs) for (const s of fogSheets(b.id, f)) out.push(new MeshBitmapLayer({ id: `planet-extra-fog-${s.id}:space`, image: s.image, mesh: s.mesh, bounds: [[0, 0], [0, 1], [1, 1], [1, 0]] as any, extensions: FAR, parameters: IN_SPACE as any }));
    if (extra.space.length) out.push(new PathLayer<(typeof extra.space)[number]>({ id: 'planet-extra-lines:space', data: extra.space, getPath: (l) => l.path.flat(), getColor: (l) => l.color, getWidth: (l) => l.width, ...SPACE_LINE }));
  }
  if (extra.ground.length) out.push(new PathLayer<(typeof extra.ground)[number]>({ id: 'planet-extra-ground', data: extra.ground, pickable: true, getPath: (l) => l.path, getColor: (l) => l.color, getWidth: (l) => l.width, widthUnits: 'pixels', jointRounded: true }));
  if (extra.dots.length) out.push(new ScatterplotLayer<(typeof extra.dots)[number]>({ id: 'planet-extra-dots', data: facing(extra.dots), pickable: true, stroked: true, getPosition: (d) => [d.lon, d.lat], radiusUnits: 'pixels', getRadius: (d) => d.radius, getFillColor: (d) => d.color, getLineColor: [40, 20, 60, 255], lineWidthMinPixels: 1 }));
  if (extra.labels.length) out.push(new TextLayer<(typeof extra.labels)[number]>({ id: 'planet-extra-labels', data: facing(extra.labels), getPosition: (l) => [l.lon, l.lat], getText: (l) => l.text, getSize: 12, getColor: (l) => l.color, getPixelOffset: [0, -14], getTextAnchor: 'middle', getAlignmentBaseline: 'center',
    outlineWidth: 4, outlineColor: [0, 0, 0, 200], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT }));
  // Moons: in Globe view where they really are, on their orbits; on flat maps, the point beneath each.
  const moons = moonsNow(b);
  if (g && moons.length) {
    const up = (m: MoonNow) => (m.km / g.radiusKm - 1) * RE_M;
    const at = (m: MoonNow): [number, number, number] => [m.lon, m.lat, globe ? up(m) : 0];
    const space = globe ? { extensions: FAR_MARK, parameters: IN_SPACE as any, billboard: true } : {};
    if (globe) out.push(new PathLayer<MoonNow>({ id: 'planet-moon-orbits:space', data: moons, getColor: [...MOON_RGB, 90], getWidth: 1, ...SPACE_LINE,
      getPath: (m) => orbitCircle(moonData!.moons.find((x) => x.name === m.name)!.track, moonData!.sun, bodyTime(b)).flatMap(([lon, lat]) => [lon, lat, up(m)]) }));
    out.push(
      new ScatterplotLayer<MoonNow>({ id: globe ? 'planet-moons:space' : 'planet-moons', data: moons, pickable: true, stroked: true, getPosition: at, radiusUnits: 'pixels', getRadius: 4.5,
        getFillColor: [...MOON_RGB, 255], getLineColor: [40, 34, 20, 255], lineWidthMinPixels: 1, onClick: ({ object }) => { if (object) goToBody(object.name.toLowerCase()); }, ...space }),
      new TextLayer<MoonNow>({ id: globe ? 'planet-moon-labels:space' : 'planet-moon-labels', data: moons, getPosition: at, getText: (m) => m.name, getSize: 12, getColor: [...MOON_RGB, 255], getPixelOffset: [8, 0], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 4, outlineColor: [0, 0, 0, 200], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT, ...space }),
    );
  }
  if (g && state.fieldLines) {
    const lines = fieldLinesNow(b, g);
    out.push(globe
      ? new PathLayer<GiantLine>({ id: 'planet-field:space', data: lines, getPath: (l) => l.path.flat(), getColor: (l) => [...l.color, 190], getWidth: 1.5, ...SPACE_LINE })
      : new PathLayer<{ p: [number, number][]; l: GiantLine }>({ id: 'planet-field:ground', data: lines.flatMap((l) => l.ground.map((p) => ({ p, l }))),
        getPath: (d) => d.p, getColor: (d) => [...d.l.color, 130], getWidth: 1.2, widthUnits: 'pixels' }));
  }
  const places = placesNow(b, globe ? (p) => tr.isLocationOccluded(new maplibregl.LngLat(p.lon, p.lat)) : null);
  if (places.length) {
    out.push(
      new ScatterplotLayer<Place>({ id: 'planet-places', data: places, pickable: true, stroked: true, getPosition: (p) => [p.lon, p.lat], radiusUnits: 'pixels', getRadius: 2.2,
        getFillColor: [...PLACE_RGB, 220], getLineColor: [0, 0, 0, 160], lineWidthMinPixels: 1 }),
      new TextLayer<Place>({ id: 'planet-place-labels', data: places, getPosition: (p) => [p.lon, p.lat], getText: (p) => p.name, getSize: 11, getColor: [...PLACE_RGB, 225], getPixelOffset: [6, 0], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 4, outlineColor: [0, 0, 0, 190], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT }),
    );
  }
  if (state.planetFeatures && landmarks(b).length) {
    const data = facing(landmarks(b).filter((f) => !b.sun || Math.abs(f.lon) <= 90));
    out.push(
      new ScatterplotLayer({
        id: 'planet-features', data, pickable: true, stroked: true,
        getPosition: (f: any) => [f.lon, f.lat], radiusUnits: 'pixels',
        getRadius: (f: any) => (f.kind === 'feature' ? 4 : 5),
        getFillColor: (f: any) => (f.kind === 'feature' ? [10, 14, 22, 180] : [...featureColor(f.kind), 255]),
        getLineColor: (f: any) => (f.kind === 'feature' ? [200, 230, 255, 255] : [40, 20, 0, 255]), lineWidthMinPixels: 1.5,
      }),
      new TextLayer({
        id: 'planet-labels', data,
        getPosition: (f: any) => [f.lon, f.lat], getText: (f: any) => f.name,
        getSize: 12, getColor: [255, 255, 255, 235], getPixelOffset: [8, 0], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 4, outlineColor: [0, 0, 0, 200], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT,
      }),
    );
  }
  // Landers, rovers (with the path driven so far) and impact sites.
  if (state.planetCraft) {
    const sites = surfaceSites(b);
    const shown = facing(sites);
    out.push(
      new PathLayer({
        id: 'planet-traverse', data: sites.filter((s) => s.path && s.path.length > 1), getPath: (d: any) => d.path,
        widthUnits: 'pixels', getWidth: 2, getColor: [...TRAVERSE_RGB, 230],
      }),
      new ScatterplotLayer({
        id: 'planet-sites', data: shown, pickable: true, stroked: true, onClick: ({ object }: any) => { if (object?.mission.id === 'galileoprobe') openProbe(); },
        getPosition: (d: any) => [d.lon, d.lat], radiusUnits: 'pixels', getRadius: (d: any) => (d.site.kind === 'impact' ? 3.5 : 5),
        getFillColor: (d: any) => siteColor(d), getLineColor: (d: any) => (d.active ? [255, 255, 255, 255] : [30, 20, 0, 230]), lineWidthMinPixels: 1.2,
      }),
      new TextLayer({
        id: 'planet-site-labels', data: shown.filter((d) => d.site.kind !== 'impact'),
        getPosition: (d: any) => [d.lon, d.lat], getText: (d: any) => d.name,
        getSize: 12, getColor: (d: any) => (d.active ? [255, 235, 190, 255] : [255, 235, 190, 170]), getPixelOffset: [8, 0], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 4, outlineColor: [0, 0, 0, 200], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT,
      }),
    );
  }
  // Spacecraft: ground track for ±1 h (past solid, future faint), the point beneath each one now.
  if (state.planetCraft && craftData?.body === b.id) {
    const paths = craftPaths(b);
    const marks = facing(craftMarkers(b));
    const rows = labelRows(marks);
    out.push(
      new PathLayer({
        id: 'planet-craft-tracks', data: paths, getPath: (d: any) => d.path, widthUnits: 'pixels', getWidth: 1.6,
        getColor: (d: any) => trackColor(d.past),
      }),
      new ScatterplotLayer({
        id: 'planet-craft', data: marks, pickable: true, stroked: true,
        getPosition: (d: any) => [d.lon, d.lat], radiusUnits: 'pixels', getRadius: 5,
        getFillColor: [...CRAFT_RGB, 255], getLineColor: [255, 255, 255, 255], lineWidthMinPixels: 1.5,
      }),
      new TextLayer({
        id: 'planet-craft-labels', data: marks,
        getPosition: (d: any) => [d.lon, d.lat],
        getText: (d: any) => (d.members.length > 1 ? d.name : `${d.name} · ${fmtDistance(d.members[0].altKm)}`),
        getSize: 12, getColor: [...CRAFT_RGB, 255], getPixelOffset: (_: any, { index }: { index: number }) => [9, 14 * rows[index]], getTextAnchor: 'start', getAlignmentBaseline: 'center',
        outlineWidth: 4, outlineColor: [0, 0, 0, 220], fontSettings: SMALL_TEXT, characterSet: 'auto', fontFamily: FONT,
      }),
    );
  }
  return out;
}

function loadPlanetTexture(b: Body, layer: string) {
  const token = ++textureToken;
  atlas.setTexture(null);
  const img = new Image();
  img.onload = () => {
    if (token !== textureToken || state.body !== b.id) return;
    tiledBase = { key: datedKey(b, { id: layer }), image: img };
    if (measure(b)) paintAtlas(b); else atlas.setTexture(img);
  };
  img.onerror = () => { if (token === textureToken) $('#planet-status').textContent = 'Could not load the whole-body image for Atlas view.'; };
  img.src = `/api/planet-texture?map=${encodeURIComponent(b.map)}&layer=${encodeURIComponent(layer)}`;
}

// ---- the Sun: a full-disk image per channel, wrapped onto the Earth-facing hemisphere
let sunTimer = 0;
let sunBlobUrl = '';
let sunNow: { regions: SunRegion[]; regionsDate: string | null; xray: { t: number; class: string } | null; f107: { t: number; flux: number } | null } | null = null;
let sunInfo: { date: string; name: string } | null = null;
let sunPlane: { image: HTMLCanvasElement; mesh: ReturnType<typeof sunPlaneMesh>; bounds: number[][] } | null = null;
async function loadSun(b: Body) {
  const charts = document.getElementById('sun-history');
  if (charts) showSunHistory(charts, state.time);
  const token = ++textureToken;
  const source = planetLayerId(b);
  const q = state.time ? `time=${state.time.toISOString()}` : '';
  const status = (text: string) => { const el = document.getElementById('planet-status'); if (el) el.textContent = text; };
  status('Loading the solar image…');
  try {
    const [info, now] = await Promise.all([
      json<any>(`/api/sun?source=${source}${q ? `&${q}` : ''}`),
      json<any>(`/api/sun-now${q ? `?${q}` : ''}`).catch(() => null),
    ]);
    if (token !== textureToken || state.body !== b.id) return;
    const img = new Image();
    img.src = info.image;
    await img.decode();
    if (token !== textureToken || state.body !== b.id) return;
    // The disk as seen from Earth at the image's own time (its tilt toward us changes through the year).
    const maps = sunMaps(img, info.size, info.radius, solarB0(new Date(info.date)));
    const blob = await new Promise<Blob | null>((r) => maps.mercator.toBlob(r, 'image/png'));
    if (!blob || token !== textureToken || state.body !== b.id) return;
    if (sunBlobUrl) URL.revokeObjectURL(sunBlobUrl);
    sunBlobUrl = URL.createObjectURL(blob);
    const src = map.getSource('planet') as maplibregl.ImageSource | undefined;
    if (src && src.type === 'image') src.updateImage({ url: sunBlobUrl, coordinates: maps.mercatorBounds });
    else {
      if (map.getLayer('planet')) map.removeLayer('planet');
      if (map.getSource('planet')) map.removeSource('planet');
      map.addSource('planet', { type: 'image', url: sunBlobUrl, coordinates: maps.mercatorBounds });
      map.addLayer({ id: 'planet', type: 'raster', source: 'planet', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, map.getStyle().layers[0]?.id);
    }
    atlas.setTexture(maps.equirect);
    const channel = SUN_CHANNELS.find((c) => String(c.source) === source);
    sunPlane = channel?.offLimb
      ? { image: offLimbImage(img, info.size, info.radius), mesh: sunPlaneMesh(solarB0(new Date(info.date)), info.size, info.radius), bounds: [[0, 0], [0, 1], [1, 1], [1, 0]] }
      : null;
    sunInfo = info;
    sunNow = now;
    b.features = (now?.regions ?? []).filter((r: SunRegion) => Math.abs(r.lon) <= 90).map((r: SunRegion) => ({
      name: `AR ${r.region}`, lat: r.lat, lon: r.lon, kind: 'region' as const, note: regionNote(r),
    }));
    setPlanetLabels(b);
    renderSunStatus(b);
    rebuild();
    renderLegend();
  } catch (err: any) {
    if (token === textureToken) status(`Could not load the solar image: ${err.message || err}`);
  }
}
function renderSunStatus(b: Body) {
  const el = document.getElementById('planet-status');
  if (!el || !sunInfo) return;
  const when = new Date(sunInfo.date);
  const asked = state.time ?? new Date();
  const lagH = Math.abs(asked.getTime() - when.getTime()) / 3600_000;
  const fmtT = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  el.innerHTML = [
    `Image: ${esc(sunInfo.name)}, ${fmtT(when)}${lagH > 24 ? ` <span class="warn">(nearest available, ${Math.round(lagH / 24)} days from the selected time)</span>` : ''}`,
    sunNow?.xray ? `X-rays (GOES): <b>${esc(sunNow.xray.class)}</b> class` : 'X-rays: not recorded for this time',
    sunNow?.f107 ? `Radio (10.7 cm flux): <b>${Math.round(sunNow.f107.flux)}</b> sfu` : '',
    sunNow?.regionsDate ? `${b.features.length} numbered active regions on the visible side (NOAA, ${sunNow.regionsDate})` : 'Active regions: none archived for this date',
  ].filter(Boolean).map((t) => `<span>${t}</span>`).join('<br>');
}
// ---- official place names, as many as fit in view
const PLACE_RGB: [number, number, number] = [196, 210, 232];
const placeTip = (p: Place) => `<b>${esc(p.name)}</b> <span class="dim">${[esc(p.kind.toLowerCase()), sizeText(p.km)].filter(Boolean).join(' · ')}</span>${p.origin ? `<br>${esc(p.origin)}` : ''}`;
/** Names already shown as landmarks aren't repeated. */
const otherPlaces = (b: Body) => {
  if (!state.placeNames) return [];
  const have = new Set(state.planetFeatures ? landmarks(b).map((f) => f.name.split(' (')[0]) : []);
  return placesOn(b.id).filter((p) => !have.has(p.name));
};
function placesNow(b: Body, hidden: ((p: { lon: number; lat: number }) => boolean) | null): Place[] {
  const rows = otherPlaces(b);
  if (!rows.length) return [];
  const at = (p: { lon: number; lat: number }): [number, number] | null => {
    if (hidden?.(p) || (!hidden && Math.abs(p.lat) > 85)) return null;
    const s = map.project([p.lon, p.lat]);
    return [s.x, s.y];
  };
  const taken = (state.planetFeatures ? landmarks(b) : []).flatMap((f) => { const s = at(f); return s ? [[s[0], s[1], f.name] as [number, number, string]] : []; });
  const box = map.getContainer();
  return fitPlaces(rows, at, { width: box.clientWidth, height: box.clientHeight }, taken).map((x) => x.place);
}
function startPlaces(b: Body) {
  if (!namedPlaces(b.id) || placesOn(b.id).length) return;
  loadPlaces(b.id).then(() => { if (state.body === b.id) { setPlanetLabels(b); rebuild(); atlas.redraw(); } }, (err) => console.warn(err));
}
function wirePlaces(el: HTMLElement, b: Body) {
  el.querySelector<HTMLInputElement>('#pn')?.addEventListener('change', (e) => { state.placeNames = (e.target as HTMLInputElement).checked; persist(); setPlanetLabels(b); rebuild(); atlas.redraw(); });
  const box = el.querySelector<HTMLInputElement>('#place-find'), out = el.querySelector<HTMLElement>('#place-found');
  if (!box || !out) return;
  const go = (p: Place) => {
    map.flyTo({ center: [p.lon, p.lat], zoom: placeZoom(p, giantOf(b)?.radiusKm ?? 1000, b.maxzoom), duration: 1500 });
    atlas.lookAt(p.lon, p.lat);
    out.innerHTML = `<p class="hint">${placeTip(p)}</p>`;
    box.value = p.name;
  };
  let found: Place[] = [];
  box.addEventListener('input', () => {
    found = findPlaces(placesOn(b.id), box.value);
    out.innerHTML = found.map((p, i) => `<button class="moment" data-i="${i}">${esc(p.name)} <span class="dim">${esc(p.kind.toLowerCase())}${p.km ? `, ${sizeText(p.km).replace(' across', '')}` : ''}</span></button>`).join('') || (box.value.trim() ? '<p class="hint">No place here has that name.</p>' : '');
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); go(found[0]); } });
  out.addEventListener('click', (e) => { const n = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i; if (n) go(found[+n]); });
}
function setPlanetLabels(b: Body | null) {
  atlas.places = b ? otherPlaces(b) : [];
  atlas.labels = [
    ...(b && state.planetGrid ? gridLabelsOf(b).map((l) => ({ lon: l.lon, lat: l.lat, name: l.text, color: 'rgba(220,230,245,0.7)', plain: true })) : []),
    ...(b && state.planetFeatures
      ? landmarks(b).filter((f) => !b.sun || Math.abs(f.lon) <= 90)
        .map((f) => ({ lon: f.lon, lat: f.lat, name: f.name, color: `rgb(${featureColor(f.kind)})` }))
      : []),
    ...(b && state.planetCraft ? surfaceSites(b).map((s) => ({ lon: s.lon, lat: s.lat, name: s.name, color: `rgba(${siteColor(s).slice(0, 3)},${s.active ? 1 : 0.65})` })) : []),
    ...(b ? extrasNow(b).labels.map((l) => ({ lon: l.lon, lat: l.lat, name: l.text, color: `rgb(${l.color.slice(0, 3)})`, plain: true })) : []),
    ...(b ? moonsNow(b).map((m) => ({ lon: m.lon, lat: m.lat, name: m.name, color: `rgb(${MOON_RGB})` })) : []),
    ...(b && state.planetCraft ? craftMarkers(b).map((m) => ({ lon: m.lon, lat: m.lat, name: m.name, color: `rgb(${CRAFT_RGB})` })) : []),
  ];
}

/** Where to put a layer that goes right on top of the base map and its close-ups. */
const aboveBase = (ids: string[]) => ids[ids.reduce((at, id, i) => (id === 'planet' || id.startsWith('planet-near-') ? i : at), -1) + 1];
/** Sharp pictures of small areas over the photographic base map; they only load when zoomed in on them. */
function setCloseups(b: Body | null) {
  for (const l of map.getStyle().layers) if (l.id.startsWith('planet-near-')) { map.removeLayer(l.id); map.removeSource(l.id); }
  if (!b || !CLOSEUPS[b.id] || !map.getLayer('planet') || planetLayerId(b) !== (b.defaultLayer ?? b.layers[0].id) || state.extras[`${b.id}-photos`] === false) return;
  for (const c of CLOSEUPS[b.id]) {
    const id = `planet-near-${c.id}`;
    map.addSource(id, { type: 'raster', tiles: [c.tiles], scheme: 'tms', tileSize: 256, bounds: c.bounds, minzoom: c.min, maxzoom: c.max, attribution: '<a href="https://science.nasa.gov/mission/mars-2020-perseverance/location-map/" target="_blank" rel="noopener">NASA/JPL-Caltech/UA/USGS, ESA/DLR/FU Berlin</a>' });
    map.addLayer({ id, type: 'raster', source: id, minzoom: c.min, paint: { 'raster-fade-duration': 150 } }, aboveBase(map.getStyle().layers.map((l) => l.id)));
  }
}
function setPlanetBase(b: Body) {
  if (b.sun) { loadSun(b); return; }
  // Between dated maps, the old one stays up until the new one is ready.
  if (b.dated && datedShown) { setDatedBase(b); return; }
  if (map.getLayer('planet')) map.removeLayer('planet');
  if (map.getSource('planet')) map.removeSource('planet');
  if (b.dated) { setDatedBase(b); return; }
  const layer = planetLayerId(b);
  map.addSource('planet', {
    type: 'raster', tiles: [`usgs://${b.map}|${layer}/{z}/{x}/{y}`], tileSize: 256, maxzoom: b.maxzoom,
    attribution: '<a href="https://astrogeology.usgs.gov/search?pmi-target=" target="_blank" rel="noopener">USGS Astrogeology</a>',
  });
  map.addLayer({ id: 'planet', type: 'raster', source: 'planet', paint: { 'raster-fade-duration': 150 } }, map.getStyle().layers[0]?.id);
  setCloseups(b);
  loadPlanetTexture(b, layer);
  if (giantOf(b)) { setMeasure(b); setPlanetNight(b); }
}

// ---- worlds with dated maps (the giant planets' clouds), and what was measured there colored on top
let datedShown = '';
/** Worlds with measurements, or at least with sunlight: every one but the Sun. */
const GIANTS: World[] = [MERCURY, MOON, VENUS, MARS, JUPITER, SATURN, URANUS, NEPTUNE, ...SMALL_WORLDS];
function giantOf(b: Body | null) { return GIANTS.find((g) => g.id === b?.id); }
const POLE_CAPS = [{ id: 'north', mesh: capMesh(1) }, { id: 'south', mesh: capMesh(-1) }];
const ringSheets = new Map<string, { image: HTMLCanvasElement; mesh: ReturnType<typeof ringMesh>; bounds: number[][] }>();
function ringSheet(id: string, sheet: RingSheet) {
  if (!ringSheets.has(id)) ringSheets.set(id, { image: paintRings(sheet), mesh: ringMesh(sheet.inner, sheet.outer), bounds: [[0, 0], [0, 1], [1, 1], [1, 0]] });
  return ringSheets.get(id)!;
}
/** Landmarks: fixed ones, plus those that move, where they were on the map shown. */
const landmarks = (b: Body) => (b.dated ? [...b.features, ...(drawnLayer(b).features ?? [])] : b.features);
const drawnLayer = (b: Body) => shownLayer(b, planetLayerId(b), bodyTime(b));
const measure = (b: Body | null) => giantOf(b)?.measures.find((m) => m.id === state.measures[b!.id]);
const measureImages = new Map<string, HTMLCanvasElement>();
/** Pictures are keyed by planet and measurement: two planets both have a "field". */
const measureFrame = (b: Body, m: Measure) => m.frame?.(bodyTime(b));
const measureKey = (b: Body, m: Measure) => `${b.id}-${m.id}${m.turns ? `_${turnNow(b)}` : m.frame ? `_${measureFrame(b, m)}` : ''}`;
function measureImage(b: Body, m: Measure) {
  const key = measureKey(b, m);
  if (!measureImages.has(key)) {
    // Of pictures that change with time, only the latest is kept.
    for (const old of [...measureImages.keys()]) if (old.startsWith(`${b.id}-${m.id}_`)) { measureImages.delete(old); planetImages.delete(old); }
    if (m.frame) { measureImages.set(key, paintMeasure(m, measureFrame(b, m))); return measureImages.get(key)!; }
    const plain = measureImages.get(`${b.id}-${m.id}`) ?? paintMeasure(m);
    measureImages.set(`${b.id}-${m.id}`, plain);
    if (m.turns) {
      // The same picture slid east, wrapping around.
      const c = document.createElement('canvas'), x = ((turnNow(b) + 360) % 360) * (plain.width / 360);
      c.width = plain.width; c.height = plain.height;
      const g = c.getContext('2d')!;
      g.drawImage(plain, x, 0); g.drawImage(plain, x - plain.width, 0);
      measureImages.set(key, c);
    }
  }
  return measureImages.get(key)!;
}
let measureShown = '';
function dropMeasure() {
  measureShown = '';
  if (map.getLayer('planet-measure')) map.removeLayer('planet-measure');
  if (map.getSource('planet-measure')) map.removeSource('planet-measure');
}
/** Draw the chosen measurement over the clouds, in both renderers. */
function setMeasure(b: Body) {
  const m = measure(b), frame = m && measureFrame(b, m);
  if (m?.picture && frame != null && !m.picture.has(frame)) { // the old one stays up while it loads
    const still = () => state.body === b.id && measure(b) === m && measureFrame(b, m) === frame;
    if (!measureShown.startsWith(`${b.id}-${m.id}`)) { dropMeasure(); paintAtlas(b); }
    m.picture.load(frame).then(() => { if (still()) { setMeasure(b); atlas.redraw(); } }, (err) => { console.warn(err); if (still()) { dropMeasure(); $('#planet-status').textContent = 'This cloud picture could not be loaded. Change the time or reload to try again.'; } });
    return;
  }
  dropMeasure();
  if (m && map.getLayer('planet') && giantOf(b)?.ready?.() !== false) {
    measureShown = measureKey(b, m);
    if (!planetImages.has(measureKey(b, m))) addPlanetImage(measureKey(b, m), measureImage(b, m));
    map.addSource('planet-measure', { type: 'raster', tiles: [`planetimg://${measureKey(b, m)}/{z}/{x}/{y}`], tileSize: 256, maxzoom: 3 });
    const ids = map.getStyle().layers.map((l) => l.id);
    map.addLayer({ id: 'planet-measure', type: 'raster', source: 'planet-measure', paint: { 'raster-fade-duration': 0, 'raster-opacity': state.measureOpacity } }, ids.includes('planet-night') ? ids[ids.indexOf('planet-night') + 1] : aboveBase(ids));
  }
  paintAtlas(b);
  if (state.view === 'globe') rebuild();
}
/** The time moved: redraw a measurement that changes with it, if its picture is now another. */
function followMeasure(b: Body) {
  const m = measure(b);
  if (!m?.turns && !m?.frame) return;
  const el = document.getElementById('measure-when');
  if (el) el.textContent = measureWhen(m, bodyTime(b));
  if (map.getLayer('planet') && measureShown !== measureKey(b, m)) setMeasure(b);
}
/** The Atlas's own copy of the base map, for worlds that aren't dated. */
let tiledBase: { key: string; image: HTMLImageElement } | null = null;
/** Put the base map, with any measurement over it, on the Atlas. */
function paintAtlas(b: Body) {
  let m = giantOf(b)?.ready?.() !== false ? measure(b) : undefined;
  if (m?.picture && !m.picture.has(measureFrame(b, m)!)) m = undefined;
  const base = b.dated ? planetImages.get(datedShown) : tiledBase?.key === datedKey(b, { id: planetLayerId(b) }) ? tiledBase.image : undefined;
  if (!base || state.view !== 'atlas') return; // built when the Atlas is opened
  const c = document.createElement('canvas');
  c.width = base.width; c.height = base.height;
  const g = c.getContext('2d')!;
  g.drawImage(base, 0, 0);
  if (m) { g.globalAlpha = state.measureOpacity; g.drawImage(measureImage(b, m), 0, 0, c.width, c.height); }
  atlas.setTexture(c);
}
const datedKey = (b: Body, l: { id: string }) => `${b.id}-${l.id}`;
async function setDatedBase(b: Body) {
  const l = drawnLayer(b), token = ++textureToken;
  const status = (text: string) => { const el = document.getElementById('planet-status'); if (el) el.textContent = text; };
  setPlanetLabels(b);
  renderDatedStatus(b);
  const key = datedKey(b, l);
  if (datedShown === key && map.getLayer('planet')) return; // the time moved, but this is still the closest map
  try {
    if (!planetImages.has(key)) {
      const res = await fetch(l.image!);
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`HTTP ${res.status}`);
      const picture = await createImageBitmap(await res.blob());
      addPlanetImage(key, picture);
      picture.close();
    }
  } catch (err: any) {
    if (token === textureToken) status(`Could not load this cloud map: ${err.message || err}`);
    return;
  }
  if (token !== textureToken || state.body !== b.id) return;
  datedShown = key;
  for (const w of BODIES) if (w.dated) for (const x of w.layers) if (datedKey(w, x) !== key) planetImages.delete(datedKey(w, x)); // ~25 MB each once decoded
  if (map.getLayer('planet')) map.removeLayer('planet');
  if (map.getSource('planet')) map.removeSource('planet');
  map.addSource('planet', { type: 'raster', tiles: [`planetimg://${key}/{z}/{x}/{y}`], tileSize: 256, maxzoom: b.maxzoom, attribution: esc(l.credit ?? '') });
  map.addLayer({ id: 'planet', type: 'raster', source: 'planet', paint: { 'raster-fade-duration': 0 } }, map.getStyle().layers[0]?.id);
  if (map.getLayer('planet-night')) { map.removeLayer('planet-night'); map.removeSource('planet-night'); } // back on top of the new clouds
  setMeasure(b);
  setPlanetNight(b);
  rebuild();
}
function renderDatedStatus(b: Body) {
  const el = document.getElementById('planet-status');
  if (!el || !b.dated) return;
  const l = drawnLayer(b), years = Math.abs(bodyTime(b) - Date.parse(l.date!)) / (365.25 * 86400_000);
  el.innerHTML = `Clouds shown: <b>${esc(l.label)}</b>${years >= 1.5 ? ` <span class="warn">(${years.toFixed(0)} years from the selected time)</span>` : ''}`;
}
/** The measured value under the pointer. */
function measureTip(at: number[] | undefined, x: number, y: number): string | null {
  const m = measure(currentBody());
  if (!m || !at || !(Math.abs(at[1]) <= 90)) return null;
  const back = map.project([at[0], at[1]]);
  if (Math.hypot(back.x - x, back.y - y) > 3) return null; // off the globe
  const v = m.value(((at[0] - (m.turns ? turnNow(currentBody()!) : 0) + 540) % 360 + 360) % 360 - 180, at[1], measureFrame(currentBody()!, m));
  return `<b>${m.short}</b> ${v == null ? 'not measured here' : `${v.toFixed(m.digits)} ${m.unit}`}`;
}
function giantControls(b: Body, g: World) {
  const m = measure(b), cur = m?.id ?? '';
  const radio = (id: string, label: string) => `<label class="pl"><input type="radio" name="jm" value="${id}" ${cur === id ? 'checked' : ''}> ${label}</label>`;
  return `${g.rings ? `<label class="pl"><input type="checkbox" id="jr" ${state.rings ? 'checked' : ''}> Rings</label>${state.rings ? `<p class="hint">${g.rings.note}</p>` : ''}` : ''}
    ${g.sunTrack ? '' : `<label class="pl"><input type="checkbox" id="jm" ${state.moons ? 'checked' : ''}> Moons</label>`}
    ${state.moons && !g.sunTrack ? `<p class="hint">${b.id === 'mars' ? 'Phobos and Deimos' : 'The large ones'}, where they are at the selected time. In Globe view they are out in space, distances to scale (zoom out to see them all) and drawn far bigger than they are; on flat maps, the mark is the point beneath each.</p>` : ''}
    <label class="pl"><input type="checkbox" id="jn" ${state.planetNight ? 'checked' : ''}> Night side</label>
    <p class="hint" id="sun-note"></p>
    ${g.magnet ? `<label class="pl"><input type="checkbox" id="jl" ${state.fieldLines ? 'checked' : ''}> Magnetic field lines</label>` : ''}
    ${state.fieldLines && g.magnet ? `<p class="hint">${g.linesNote}</p>` : ''}
    ${(g.extras ?? []).map((x) => { const on = extrasOn(b).includes(x); return `<label class="pl"><input type="checkbox" data-extra="${x.id}" ${on ? 'checked' : ''}> ${x.label}</label>${on ? `<p class="hint" id="extra-${x.id}">${extraNote(x, b)}</p>` : ''}`; }).join('')}
    ${g.measures.length ? `<h3 class="ph">Measured</h3>
    ${radio('', g.plain ?? 'Clouds only')}${g.measures.map((x) => radio(x.id, x.label)).join('')}` : ''}
    ${m ? `<label class="pl">Color strength <input type="range" id="jo" min="0.2" max="1" step="0.05" value="${state.measureOpacity}"></label><p class="hint"><span id="measure-when">${measureWhen(m, bodyTime(b))}</span>. ${m.note}</p>` : ''}
    ${g.charts.map((c) => `<details class="chart" data-chart="${c.id}"><summary class="ph">${c.title}</summary>${c.html()}</details>`).join('')}`;
}
function openProbe() {
  const d = document.querySelector<HTMLDetailsElement>('.chart[data-chart=galileo]');
  if (!d) return;
  document.body.classList.remove('panel-collapsed');
  d.open = true;
  d.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function wireGiant(el: HTMLElement, b: Body, g: World) {
  const chartEls = () => [...el.querySelectorAll<HTMLDetailsElement>('details.chart')];
  chartEls().forEach((d, i) => g.charts[i].wire(d));
  const redraw = () => {
    const open = chartEls().map((d) => d.open), top = el.scrollTop;
    persist(); renderPlanetPanel(); renderLegend(); rebuild(); atlas.redraw();
    chartEls().forEach((d, i) => { d.open = open[i]; });
    el.scrollTop = top;
  };
  el.querySelector<HTMLInputElement>('#jl')?.addEventListener('change', (e) => { state.fieldLines = (e.target as HTMLInputElement).checked; redraw(); });
  el.querySelector<HTMLInputElement>('#jm')?.addEventListener('change', (e) => { state.moons = (e.target as HTMLInputElement).checked; setPlanetLabels(b); redraw(); });
  el.querySelector<HTMLInputElement>('#jn')!.addEventListener('change', (e) => { state.planetNight = (e.target as HTMLInputElement).checked; setPlanetNight(b); redraw(); });
  el.querySelector<HTMLInputElement>('#jr')?.addEventListener('change', (e) => { state.rings = (e.target as HTMLInputElement).checked; redraw(); });
  el.querySelectorAll<HTMLInputElement>('[data-extra]').forEach((c) => c.addEventListener('change', () => { state.extras[`${b.id}-${c.dataset.extra}`] = c.checked; if (c.dataset.extra === 'photos') setCloseups(b); setPlanetLabels(b); redraw(); }));
  el.querySelectorAll<HTMLInputElement>('input[name=jm]').forEach((r) => r.addEventListener('change', () => { state.measures[b.id] = r.value; setMeasure(b); redraw(); }));
  const strength = el.querySelector<HTMLInputElement>('#jo');
  strength?.addEventListener('input', () => {
    state.measureOpacity = +strength.value;
    if (map.getLayer('planet-measure')) map.setPaintProperty('planet-measure', 'raster-opacity', state.measureOpacity);
    if (state.view === 'globe') rebuild(); // the poles are drawn apart
  });
  strength?.addEventListener('change', () => { persist(); paintAtlas(b); });
}

/** Switch the whole app between Earth and another world. */
function applyBody() {
  const b = currentBody();
  document.body.classList.toggle('planet', !!b);
  document.body.classList.toggle('sun', !!b?.sun);
  clearInterval(sunTimer);
  clearInterval(craftTimer);
  craftData = null;
  datedShown = '';
  atlas.night = null;
  if (styleReady) {
    dropMeasure();
    if (map.getLayer('planet-night')) { map.removeLayer('planet-night'); map.removeSource('planet-night'); }
  }
  ($('#body') as HTMLSelectElement).value = state.body;
  scheduleDates();
  if (!styleReady) return;
  state.gen++; // drop any Earth responses still in flight
  setCloseups(null);
  if (b) {
    for (const id of state.timers.keys()) clearInterval(state.timers.get(id));
    state.timers.clear();
    wind.setGrid(null);
    map.setTerrain(null);
    state.selection = null;
    renderSelection();
    for (const l of map.getStyle().layers) {
      if ((l.type as string) === 'custom' || l.id === 'planet' || l.id.startsWith('planet-')) continue;
      if (!hiddenEarth.has(l.id)) hiddenEarth.set(l.id, (map.getLayoutProperty(l.id, 'visibility') as string) ?? 'visible');
      map.setLayoutProperty(l.id, 'visibility', 'none');
    }
    setPlanetBase(b);
    startPlaces(b);
    startCraft(b);
    const g = giantOf(b);
    if (g?.load && !g.ready?.()) g.load().then(() => {
      if (state.body !== b.id) return;
      setMeasure(b); renderPlanetPanel(); setPlanetLabels(b); renderLegend(); rebuild(); atlas.redraw();
    }, (err) => { console.warn(err); if (state.body === b.id) $('#planet-status').textContent = 'The measured maps could not be loaded. Reload to try again.'; });
    if (b.sun) {
      // Face the Earth-facing side; refresh live images every 10 minutes.
      map.jumpTo({ center: [0, 0] });
      atlas.lookAt(0, 0);
      if (!state.time) sunTimer = window.setInterval(() => state.body === b.id && loadSun(b), 10 * 60_000);
    }
  } else {
    if (map.getLayer('planet')) map.removeLayer('planet');
    if (map.getSource('planet')) map.removeSource('planet');
    for (const [id, vis] of hiddenEarth) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis as 'visible' | 'none');
    hiddenEarth.clear();
    atlas.setTexture(null);
    for (const id of state.enabled) enable(id);
  }
  setPlanetLabels(b);
  renderPlanetPanel();
  updateBodyScale();
  renderLegend();
  rebuild();
}

function goToBody(id: string) {
  if (id !== 'earth' && !bodyById(id)) return; // Uranus's and Neptune's moons have no maps here yet
  state.body = id;
  persist();
  applyBody();
}

/** Grid and spacecraft toggles, shared by every world's panel. */
function contextControls(b: Body) {
  return `<label class="pl"><input type="checkbox" id="pg" ${state.planetGrid ? 'checked' : ''}> Grid, equator, prime meridian &amp; poles</label>
    <label class="pl"><input type="checkbox" id="pc" ${state.planetCraft ? 'checked' : ''}> Spacecraft (ground tracks ±1 h)${b.sun ? '' : ', landers &amp; rovers'}</label>
    <div class="hint" id="craft-list"></div>
    ${b.sun ? '' : '<div id="missions"></div>'}
    <p class="hint">Positions: <a href="https://ssd.jpl.nasa.gov/horizons/" target="_blank" rel="noopener">JPL Horizons</a>${b.sun ? ' (longitude 0 faces Earth)' : ''}. The scale bar (top right) is in ${esc(b.name)}’s own kilometers.</p>`;
}

/** Every mission to this world on one time axis; click one to go to that moment. */
function renderMissions(b: Body) {
  const el = document.getElementById('missions');
  if (!el) return;
  const rows = timeline(b.id);
  if (!rows.length) { el.innerHTML = ''; return; }
  const t = bodyTime(b);
  const ax = axis(rows);
  const pct = (x: number) => `${(ax.pos(x) * 100).toFixed(2)}%`;
  const here = new Set([...presentAt(b.id, t).map((p) => p.mission.id), ...sitesAt(b.id, t).filter((s) => s.active).map((s) => s.mission.id)]);
  const moments = MOMENTS[b.id] ?? [];
  el.innerHTML = `
    <h3 class="ph">Missions <span class="dim">(${rows.length} · click one to go there)</span></h3>
    <div class="tl">
      <div class="tl-axis"><span></span><span class="tl-bar">${ax.ticks.map((k) => `<i style="left:${pct(k.t)}${ax.pos(k.t) > 0.9 ? ';transform:translateX(-100%)' : ''}">${k.label}</i>`).join('')}</span></div>
      ${rows.map((r) => `<button class="tl-row${here.has(r.mission.id) ? ' here' : ''}" data-jump="${r.jump}" data-id="${r.mission.id}"
          title="${esc(`${r.mission.name} (${r.mission.agency}, ${KIND_LABEL[r.mission.kind]}): ${r.mission.note}`)}">
        <span class="tl-name"><i style="background:rgb(${KIND_RGB[r.mission.kind]})"></i>${esc(r.mission.name)} <span class="dim">${fmtYears(r.from, r.to)}</span></span>
        <span class="tl-bar">${r.segments.map((s) => `<b class="seg ${s.kind}" style="left:${pct(s.from)};width:max(3px, ${((ax.pos(s.to) - ax.pos(s.from)) * 100).toFixed(2)}%)"></b>`).join('')}<i class="cur" style="left:${pct(t)}"></i></span>
      </button>`).join('')}
    </div>
    <div class="chips tl-key"><span><b class="seg orbit"></b>orbit</span><span><b class="seg flyby"></b>flyby</span><span><b class="seg landed"></b>on the surface</span><span><b class="seg impact"></b>impact</span><span><b class="seg cruise"></b>en route</span></div>
    ${moments.length ? `<h3 class="ph">Moments</h3>${moments.map(([iso, label]) => `<button class="moment" data-jump="${Date.parse(iso)}">${iso.slice(0, 10)} · ${esc(label)}</button>`).join('')}` : ''}
    <p class="hint">Dates and sites: mission records. Trajectories: JPL Horizons, where it has them; rover drives: NASA MMGIS.</p>`;
  el.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((btn) => btn.addEventListener('click', () => {
    const jump = +btn.dataset.jump!;
    setTime(jump >= Date.now() ? null : new Date(jump));
    // Center a landing or impact site, if the mission has one here.
    const site = MISSIONS.find((m) => m.id === btn.dataset.id)?.sites?.find((x) => x.body === b.id);
    if (site) { map.easeTo({ center: [site.lon, site.lat], duration: 800 }); atlas.lookAt(site.lon, site.lat); }
  }));
}

function renderPlanetPanel() {
  const b = currentBody();
  const el = $('#planet-panel');
  if (!b) { el.innerHTML = ''; return; }
  const cur = planetLayerId(b), giant = giantOf(b);
  const channel = b.sun ? SUN_CHANNELS.find((c) => String(c.source) === cur) : null;
  el.innerHTML = b.sun ? `
    <p class="facts">${esc(b.facts)}</p>
    <h3 class="ph">Channel <span class="dim">(wavelength · filter)</span></h3>
    ${b.layers.map((l) => `<label class="pl"><input type="radio" name="pl" value="${l.id}" ${l.id === cur ? 'checked' : ''}> ${esc(l.label)}</label>`).join('')}
    ${channel ? `<p class="hint">${esc(channel.note)}</p>` : ''}
    <h3 class="ph">Overlays</h3>
    <label class="pl"><input type="checkbox" id="pf" ${state.planetFeatures ? 'checked' : ''}> Active regions (NOAA)</label>
    ${contextControls(b)}
    <p class="hint" id="planet-status"></p>
    <h3 class="ph">Activity</h3>
    <div class="chart" id="sun-history"></div>
    <p class="hint">Only the Earth-facing half is ever seen, so the far side is dark. Use the time control for any moment since 2010 (SDO).
      Images: <a href="https://helioviewer.org" target="_blank" rel="noopener">Helioviewer</a> (NASA SDO, NSO GONG, JAXA/NASA Hinode, ESA PROBA2). Regions, X-ray and radio flux: <a href="https://www.swpc.noaa.gov" target="_blank" rel="noopener">NOAA SWPC</a>.</p>` : `
    <p class="facts">${esc(b.facts)}</p>
    <h3 class="ph">${b.dated ? 'Cloud map' : 'Base map'}</h3>
    ${b.dated
      ? `<select id="cloud-map" aria-label="Cloud map">${b.layers.map((l) => `<option value="${l.id}" ${l.id === cur ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select><p class="hint" id="planet-status"></p>`
      : b.layers.map((l) => `<label class="pl"><input type="radio" name="pl" value="${l.id}" ${l.id === cur ? 'checked' : ''}> ${esc(l.label)}</label>`).join('')}
    <h3 class="ph">Overlays</h3>
    <label class="pl"><input type="checkbox" id="pf" ${state.planetFeatures ? 'checked' : ''} ${landmarks(b).length ? '' : 'disabled'}> Landmarks <span class="dim">(${landmarks(b).length})</span></label>
    ${namedPlaces(b.id) ? `<label class="pl"><input type="checkbox" id="pn" ${state.placeNames ? 'checked' : ''}> Place names <span class="dim">(${namedPlaces(b.id).toLocaleString('en-US')}; zoom in for more)</span></label>
    <input type="search" id="place-find" placeholder="Find a place on ${esc(b.name)}" aria-label="Find a place on ${esc(b.name)}" autocomplete="off"><div id="place-found"></div><p class="hint">Names: <a href="https://planetarynames.wr.usgs.gov" target="_blank" rel="noopener">IAU, USGS Gazetteer</a>. Point at one to see what it’s named after.</p>` : ''}
    ${giant ? giantControls(b, giant) : ''}
    ${contextControls(b)}
    <p class="hint">${giant ? giant.credits : `Maps: <a href="https://astrogeology.usgs.gov" target="_blank" rel="noopener">USGS Astrogeology</a> (NASA/ESA/JAXA mission mosaics). The time control moves the spacecraft, not the maps; Earth layers apply to Earth only.`}</p>
    ${b.dated ? '' : '<p class="hint" id="planet-status"></p>'}`;
  if (b.sun) { renderSunStatus(b); showSunHistory($('#sun-history'), state.time); }
  wirePlaces(el, b);
  if (giant) wireGiant(el, b, giant);
  renderDatedStatus(b);
  renderSunNote(b);
  renderCraftList(b);
  renderMissions(b);
  el.querySelector<HTMLInputElement>('#pg')?.addEventListener('change', (e) => {
    state.planetGrid = (e.target as HTMLInputElement).checked; persist(); setPlanetLabels(b); rebuild();
  });
  el.querySelector<HTMLInputElement>('#pc')?.addEventListener('change', (e) => {
    state.planetCraft = (e.target as HTMLInputElement).checked; persist(); setPlanetLabels(b); rebuild(); renderLegend();
  });
  el.querySelectorAll<HTMLInputElement>('input[name=pl]').forEach((r) => r.addEventListener('change', () => {
    state.planetLayer[b.id] = r.value;
    persist();
    setPlanetBase(b);
    if (b.sun) renderPlanetPanel(); // channel description
  }));
  el.querySelector<HTMLSelectElement>('#cloud-map')?.addEventListener('change', (e) => {
    state.planetLayer[b.id] = (e.target as HTMLSelectElement).value;
    persist();
    setPlanetBase(b);
    rebuild();
  });
  el.querySelector<HTMLInputElement>('#pf')?.addEventListener('change', (e) => {
    state.planetFeatures = (e.target as HTMLInputElement).checked;
    persist();
    applyBody();
  });
}

const bodySel = $<HTMLSelectElement>('#body');
{
  const families = ['Star', 'Earth', 'Planets', 'Moons of Mars', 'Asteroid belt', 'Moons of Jupiter', 'Moons of Saturn', 'Moons of Neptune', 'Kuiper belt'];
  bodySel.innerHTML = families.map((f) => {
    const items = (f === 'Earth' ? [{ id: 'earth', name: 'Earth' }] : []).concat(BODIES.filter((b) => b.family === f));
    return `<optgroup label="${f}">${items.map((b) => `<option value="${b.id}">${b.name}</option>`).join('')}</optgroup>`;
  }).join('');
  bodySel.value = state.body;
  bodySel.addEventListener('change', () => goToBody(bodySel.value));
}

// ------------------------------------------------------------------ time control
const tDate = $<HTMLInputElement>('#t-date');
const tHour = $<HTMLInputElement>('#t-hour');
const pad = (n: number) => String(n).padStart(2, '0');
/** The time the controls point at (selected, or now when live). */
const shown = () => state.time ?? new Date();

function renderTimeLabel() {
  const t = shown();
  tDate.max = todayUTC();
  // Don't fight the user while they're editing a control (the live clock re-renders every second).
  const editing = document.activeElement === tDate || document.activeElement === tHour;
  if (!editing) {
    tDate.value = t.toISOString().slice(0, 10);
    tHour.value = String(t.getUTCHours());
    $('#t-hour-label').textContent = `${pad(t.getUTCHours())}:${state.time ? '00' : pad(t.getUTCMinutes())}`;
  }
  const live = !state.time;
  $('#time-now').textContent = live ? '' : `${t.toISOString().slice(0, 10)} ${pad(t.getUTCHours())}:00`;
  renderViewLabel();
  document.body.classList.toggle('historical', !live);
  $('#live-btn').setAttribute('aria-pressed', String(live));
  $('#time-hint').textContent = state.body !== 'earth'
    ? (live ? 'Live. Pick a date (back to 1959) to see which spacecraft were here then, and where.' : currentBody()?.dated ? 'Spacecraft as they were at this time, over the cloud map taken closest to it.' : `Spacecraft, landers and rovers as they were at this time.${state.body === 'venus' ? ' Clouds are the pictures taken closest to it.' : state.body === 'mercury' ? ' Sunlight and temperature follow it.' : state.body === 'moon' ? ' Sunlight, temperature and events follow it.' : giantOf(currentBody()) ? ' Weather and frost follow the season.' : ' The maps don’t change.'}`)
    : live
    ? 'Live. Satellite imagery shows its newest complete day; anything older is marked with its date.'
    : 'Layers with nothing for this time say so and offer their nearest date. “Data dates” shows what each one covers.';
  $('#time-banner').textContent = live ? '' : `Viewing ${t.toISOString().slice(0, 10)} ${pad(t.getUTCHours())}:00 UTC`;
}

// Foldable View and Time sections. Folded, each header still says what's chosen.
const controlSections = [...document.querySelectorAll<HTMLDetailsElement>('.ctl')];
for (const d of controlSections) {
  d.open = !state.closedControls.includes(d.dataset.ctl!);
  d.addEventListener('toggle', () => {
    state.closedControls = controlSections.filter((x) => !x.open).map((x) => x.dataset.ctl!);
    persist();
  });
}
function renderViewLabel() {
  const view = state.view === 'atlas' ? PROJECTIONS[state.atlasProj]?.label ?? 'Atlas' : state.view === 'globe' ? 'Globe' : 'Flat';
  $('#view-now').textContent = `${bodySel.selectedOptions[0]?.text ?? ''} · ${view}`;
}

let commitTimer = 0;
/** Move to a moment (null = live). Reloads time-dependent layers, debounced so stepping stays smooth. */
function setTime(t: Date | null) {
  if (t && t.getTime() > Date.now()) t = null; // the future is just "live"
  if (t) t = new Date(Math.floor(t.getTime() / 3600_000) * 3600_000);
  state.time = t;
  state.gen++;
  renderTimeLabel();
  if (state.selection?.layer === 'tags') renderSelection(); // its card is about the selected day
  clearTimeout(commitTimer);
  commitTimer = window.setTimeout(() => {
    const b = currentBody();
    if (b?.sun) {
      clearInterval(sunTimer);
      loadSun(b);
      startCraft(b);
      if (!state.time) sunTimer = window.setInterval(() => state.body === b.id && loadSun(b), 10 * 60_000);
      return;
    }
    if (b) { // other worlds: only the spacecraft move
      if (b.dated) setPlanetBase(b);
      followMeasure(b); // it can change even when the base map stays
      startCraft(b);
      renderMissions(b);
      renderLegend();
      atlas.redraw();
      rebuild();
      return;
    }
    for (const id of state.enabled) {
      const def = byId.get(id)!;
      if (followsTime(def)) enable(id);
      else setStatus(id, { note: unavailable(def) });
    }
    rebuild();
    renderLegend();
  }, 350);
}
const at = (date: string, hour: number) => new Date(`${date}T${pad(hour)}:00:00Z`);
tDate.addEventListener('change', () => tDate.value && setTime(at(tDate.value, +tHour.value)));
tHour.addEventListener('input', () => { $('#t-hour-label').textContent = `${pad(+tHour.value)}:00`; });
tHour.addEventListener('change', () => setTime(at(tDate.value, +tHour.value)));
const step = (hours: number) => setTime(new Date(shown().getTime() + hours * 3600_000));
$('#t-dm').addEventListener('click', () => step(-24));
$('#t-hm').addEventListener('click', () => step(-3));
$('#t-hp').addEventListener('click', () => step(3));
$('#t-dp').addEventListener('click', () => step(24));
$('#live-btn').addEventListener('click', () => setTime(null));
$('#panel-toggle').addEventListener('click', () => { document.body.classList.toggle('panel-collapsed'); atlas.redraw(); });

applyView();
document.body.classList.toggle('planet', state.body !== 'earth');
renderPlanetPanel();
renderLegend();
LAYERS.forEach((l) => renderStatus(l.id));
renderTimeLabel();
renderClock();
