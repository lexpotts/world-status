import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { Atlas, PROJECTIONS } from './atlas';
import { antisolar, LAYERS, tooltip } from './layers';
import type { Ctx, DeckDef, LayerDef, RasterDef, WindDef } from './types';
import { WindParticles, type WindGrid, type WindHost } from './wind';

// ------------------------------------------------------------------ state
type View = 'globe' | 'mercator' | 'atlas';
interface Status { loading: boolean; error: string | null; at: number | null; note?: string | null }

const todayUTC = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400_000).toISOString().slice(0, 10);
const saved = (() => { try { return JSON.parse(localStorage.getItem('ws:state') || '{}'); } catch { return {}; } })();

const state = {
  enabled: new Set<string>(saved.enabled ?? LAYERS.filter((l) => l.defaultOn).map((l) => l.id)),
  opacity: new Map<string, number>(Object.entries(saved.opacity ?? {})),
  data: new Map<string, unknown>(),
  status: new Map<string, Status>(),
  timers: new Map<string, number>(),
  view: (saved.view ?? 'globe') as View,
  atlasProj: (saved.atlasProj ?? 'orthographic') as string,
  /** Layer groups expanded in the panel; null = default (groups with something on). */
  openGroups: (saved.openGroups ?? null) as string[] | null,
  /** Selected historical moment; null = live. */
  time: null as Date | null,
  /** Bumped whenever the time changes so late responses for an old time are dropped. */
  gen: 0,
  selection: null as Ctx['selection'],
};
function persist() {
  try {
    localStorage.setItem('ws:state', JSON.stringify({
      enabled: [...state.enabled], view: state.view, atlasProj: state.atlasProj,
      opacity: Object.fromEntries(state.opacity),
      openGroups: state.openGroups,
    }));
  } catch { /* storage unavailable */ }
}
// Live imagery uses yesterday: today's daily mosaics are still filling in.
const imageryDate = () => (state.time ? state.time.toISOString().slice(0, 10) : todayUTC(-1));
const ctx = (): Ctx => ({
  date: imageryDate(),
  time: state.time,
  now: state.time ?? new Date(),
  selection: state.selection,
  select: (layer, id) => {
    state.selection = id == null ? null : { layer, id };
    renderSelection();
    rebuild();
  },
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
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');

const overlay = new MapboxOverlay({
  interleaved: true,
  layers: [],
  getTooltip: ({ object, layer }) => {
    if (!object || !layer) return null;
    const html = tooltip(layer.id, object, state.data.get(layer.id), (state.time ?? new Date()).getTime());
    return html ? { html, className: 'tip' } : null;
  },
});
map.addControl(overlay as unknown as maplibregl.IControl);

const atlas = new Atlas(document.getElementById('atlas') as HTMLCanvasElement);
atlas.points = () => {
  const c = ctx();
  return deckDefs().flatMap((d) => (d.atlas && state.data.has(d.id) ? [d.atlas(state.data.get(d.id), c)] : []));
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
map.on('move', () => wind.viewChanged());
map.on('resize', () => wind.viewChanged());
atlas.onChange = () => wind.viewChanged();
// Handy for poking at things from the devtools console during development.
if (import.meta.env.DEV) Object.assign(window, { __ws: { map, atlas, wind, state } });

async function loadWind(def: WindDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    const t = state.time ? `&time=${state.time.toISOString()}` : '';
    const res = await fetch(`/api/wind?level=${def.level}${t}`);
    const grid = await res.json();
    if (!res.ok || grid.error) throw new Error(grid.error || `HTTP ${res.status}`);
    if (!state.enabled.has(def.id) || gen !== state.gen) return;
    state.data.set(def.id, grid);
    wind.setGrid(grid as WindGrid);
    setStatus(def.id, { loading: false, at: Date.now() });
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

let styleReady = false;
map.on('style.load', () => {
  styleReady = true;
  applyView();
  for (const id of state.enabled) enable(id);
  rebuild();
});
map.on('click', (e) => {
  // Clicking empty map clears selection.
  const hit = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 4 });
  if (!hit && state.selection) ctx().select('', null);
});

// ------------------------------------------------------------------ layers
// Layers flagged unavailable for the selected time are skipped even if they hold data.
const deckDefs = () => LAYERS.filter((l): l is DeckDef =>
  l.kind === 'deck' && state.enabled.has(l.id) && !state.status.get(l.id)?.note);
const RASTER_Z = ['Imagery', 'Ocean', 'Air quality', 'Weather'];
const rasterOrder = LAYERS.filter((l): l is RasterDef => l.kind === 'raster')
  .sort((a, b) => RASTER_Z.indexOf(a.group) - RASTER_Z.indexOf(b.group));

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
      setStatus(def.id, { loading: false, at: null, note: 'needs API key' });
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
function rasterBeforeId(def: RasterDef): string | undefined {
  const i = rasterOrder.indexOf(def);
  for (const above of rasterOrder.slice(i + 1)) if (map.getLayer(above.id)) return above.id;
  return firstLabelLayer();
}
async function loadRaster(def: RasterDef) {
  setStatus(def.id, { loading: true, error: null });
  const gen = state.gen;
  try {
    const tiles = await def.tiles(ctx());
    if (!state.enabled.has(def.id) || !styleReady || gen !== state.gen) return;
    const src = map.getSource(def.id) as maplibregl.RasterTileSource | undefined;
    if (src) src.setTiles(tiles);
    else {
      map.addSource(def.id, {
        type: 'raster', tiles, tileSize: 256, maxzoom: def.maxzoom,
        attribution: `<a href="${def.source.url}" target="_blank" rel="noopener">${def.source.label}</a>`,
      });
      map.addLayer({
        id: def.id, type: 'raster', source: def.id,
        paint: { 'raster-opacity': state.opacity.get(def.id) ?? def.opacity ?? 1, 'raster-fade-duration': 200 },
      }, rasterBeforeId(def));
    }
    setStatus(def.id, { loading: false, at: Date.now() });
  } catch (err: any) {
    if (gen === state.gen) setStatus(def.id, { loading: false, error: err.message || String(err) });
  }
}

/** Why a layer can't show the selected time, or null if it can. */
function unavailable(def: LayerDef): string | null {
  if (!state.time) return null;
  if (def.liveOnly) return 'live only';
  if (def.historyLimitMs && Date.now() - state.time.getTime() > def.historyLimitMs) return 'no data this far back';
  return null;
}
/** Remove whatever a layer currently shows, without turning it off. */
function clearShown(id: string) {
  const def = byId.get(id)!;
  clearInterval(state.timers.get(id));
  state.timers.delete(id);
  state.data.delete(id);
  if (def.kind === 'raster') {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  } else if (def.kind === 'wind') wind.setGrid(null);
  if (state.selection?.layer === id) { state.selection = null; renderSelection(); }
}

function enable(id: string) {
  const def = byId.get(id);
  if (!def || !styleReady) return;
  const na = unavailable(def);
  if (na) {
    clearShown(id);
    setStatus(id, { loading: false, error: null, at: null, note: na });
    rebuild();
    return;
  }
  setStatus(id, { note: null });
  const load = () => (def.kind === 'deck' ? loadDeck(def) : def.kind === 'wind' ? loadWind(def) : loadRaster(def));
  load();
  clearInterval(state.timers.get(id));
  // A past moment doesn't change, so only live data refreshes on a timer.
  if (def.refreshMs && !state.time) state.timers.set(id, window.setInterval(load, def.refreshMs));
}
function disable(id: string) {
  const def = byId.get(id)!;
  clearInterval(state.timers.get(id));
  state.timers.delete(id);
  if (def.kind === 'raster') {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  } else if (def.kind === 'wind') {
    state.data.delete(id);
    wind.setGrid(null);
  } else {
    state.data.delete(id);
    if (state.selection?.layer === id) state.selection = null;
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
function rebuild() {
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => {
    rebuildQueued = false;
    const c = ctx();
    const layers = deckDefs().flatMap((d) => {
      if (!state.data.has(d.id)) return [];
      const out = d.render(state.data.get(d.id), c);
      return out == null ? [] : Array.isArray(out) ? out : [out];
    });
    overlay.setProps({ layers });
    atlas.night = state.enabled.has('daynight') ? () => antisolar(new Date()) : null;
    atlas.redraw();
  });
}
// Animated layers (satellites, terminator) re-render on their own cadence.
const lastTick = new Map<string, number>();
setInterval(() => {
  const now = Date.now();
  let dirty = false;
  for (const d of deckDefs()) {
    if (!d.tickMs) continue;
    if (now - (lastTick.get(d.id) ?? 0) >= d.tickMs) { lastTick.set(d.id, now); dirty = true; }
  }
  if (dirty) rebuild();
  renderClock();
}, 1000);

// ------------------------------------------------------------------ view
function applyView() {
  const atlasOn = state.view === 'atlas';
  document.body.dataset.view = state.view;
  atlas.visible = atlasOn;
  wind.setHost(atlasOn ? atlasHost : mapHost);
  if (atlasOn) { atlas.setProjection(state.atlasProj); atlas.redraw(); }
  else if (styleReady) {
    map.setProjection({ type: state.view });
    map.resize();
  }
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  (document.getElementById('proj') as HTMLSelectElement).disabled = !atlasOn;
}

// ------------------------------------------------------------------ panel
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const panel = $('#layers');
const groups = [...new Set(LAYERS.map((l) => l.group))];
const GROUP_ORDER = ['Movement', 'Hazards', 'Weather', 'Air quality', 'Space', 'Ocean', 'Imagery', 'Context'];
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
      <div class="more">
        <p>${def.desc} <a href="${def.source.url}" target="_blank" rel="noopener">${def.source.label}</a></p>
        <p class="hist">⏱ ${def.history ?? ((def as RasterDef).dated ? 'Daily, any past date.' : 'Fixed dataset.')}</p>
        ${def.kind === 'raster' ? `<input class="opacity" type="range" min="0" max="1" step="0.05" value="${state.opacity.get(def.id) ?? def.opacity ?? 1}" aria-label="${def.name} opacity">` : ''}
      </div>`;
    row.querySelector<HTMLInputElement>('input[type=checkbox]')!.addEventListener('change', (e) => toggle(def.id, (e.target as HTMLInputElement).checked));
    row.querySelector<HTMLInputElement>('.opacity')?.addEventListener('input', (e) => {
      const v = +(e.target as HTMLInputElement).value;
      state.opacity.set(def.id, v);
      if (map.getLayer(def.id)) map.setPaintProperty(def.id, 'raster-opacity', v);
      persist();
    });
    sec.appendChild(row);
  }
  panel.appendChild(sec);
}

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
  if (!state.enabled.has(id) || !s) { el.textContent = ''; el.title = ''; return; }
  if (s.note) { el.textContent = s.note; el.title = def.history ?? ''; return; }
  if (s.loading) { el.textContent = 'loading…'; el.title = ''; return; }
  if (s.error) { el.textContent = 'error'; el.title = s.error; return; }
  const data = state.data.get(id);
  let count = def.kind === 'deck' && def.count && data != null ? def.count(data) : '';
  if (def.kind === 'wind' && data) {
    const g = data as WindGrid;
    const hh = (t: number) => new Date(t).toISOString().slice(11, 13);
    count = `GFS ${hh(g.refTime)}Z +${g.forecastHour}h`;
    el.title = `model run ${new Date(g.refTime).toISOString().slice(0, 16)}Z, valid ${new Date(g.validTime).toISOString().slice(0, 16)}Z`;
    el.textContent = count;
    return;
  }
  el.textContent = count || (s.at ? 'on' : '');
  el.title = s.at ? `updated ${ago(s.at)} ago` : '';
}
function renderLegend() {
  const items = LAYERS.filter((l) => state.enabled.has(l.id) && l.legend && !state.status.get(l.id)?.note);
  $('#legend').innerHTML = items.map((l) => `<div class="legend-item"><b>${l.name}</b>${l.legend}</div>`).join('');
}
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
  if (!state.time) renderTimeLabel();
}
function renderSelection() {
  const box = $('#selection');
  const sel = state.selection;
  if (!sel) { box.hidden = true; return; }
  const data: any = state.data.get(sel.layer);
  let html = '';
  let links: [string, string][] = [];
  if (sel.layer === 'aircraft') {
    const p = data?.rows.find((r: any) => r[0] === sel.id);
    if (p) {
      html = tooltip('aircraft', p, data)!;
      links = [['ADS-B Exchange', `https://globe.adsbexchange.com/?icao=${p[0]}`]];
      if (p[1]) links.push(['FlightAware', `https://www.flightaware.com/live/flight/${encodeURIComponent(p[1])}`]);
    }
  } else if (sel.layer === 'ships') {
    const s = data?.rows.find((r: any) => r[0] === sel.id);
    if (s) { html = tooltip('ships', s, data)!; links = [['MarineTraffic', `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${s[0]}`]]; }
  } else if (sel.layer.startsWith('sat-')) {
    const r = data?.recs.find((x: any) => x.norad === sel.id);
    if (r) { html = `<b>${r.name}</b><br><span class="dim">NORAD ${r.norad} · white line = next 100 min</span>`; links = [['N2YO', `https://www.n2yo.com/satellite/?s=${r.norad}`]]; }
  }
  box.hidden = !html;
  box.innerHTML = `${html}<div class="links">${links.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener">${n} ↗</a>`).join('')}</div><button class="close" aria-label="Clear selection">×</button>`;
  box.querySelector('.close')!.addEventListener('click', () => ctx().select('', null));
}

// View + date controls
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
  b.addEventListener('click', () => { state.view = b.dataset.view as View; applyView(); persist(); }));
const projSel = $<HTMLSelectElement>('#proj');
projSel.innerHTML = Object.entries(PROJECTIONS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
projSel.value = state.atlasProj;
projSel.addEventListener('change', () => { state.atlasProj = projSel.value; atlas.setProjection(projSel.value); persist(); });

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
  document.body.classList.toggle('historical', !live);
  $('#live-btn').setAttribute('aria-pressed', String(live));
  $('#time-hint').textContent = live
    ? 'Live. Daily imagery shows the latest complete day (yesterday). Pick a date or hour to look back.'
    : 'Aircraft & ships are live only · radar: last 2 h · wind: ~10 days · fires: 7 days (more with a FIRMS key).';
  $('#time-banner').textContent = live ? '' : `Viewing ${t.toISOString().slice(0, 10)} ${pad(t.getUTCHours())}:00 UTC`;
}

let commitTimer = 0;
/** Move to a moment (null = live). Reloads time-dependent layers, debounced so stepping stays smooth. */
function setTime(t: Date | null) {
  if (t && t.getTime() > Date.now()) t = null; // the future is just "live"
  if (t) t = new Date(Math.floor(t.getTime() / 3600_000) * 3600_000);
  state.time = t;
  state.gen++;
  renderTimeLabel();
  clearTimeout(commitTimer);
  commitTimer = window.setTimeout(() => {
    for (const id of state.enabled) {
      const def = byId.get(id)!;
      // Satellites and the terminator are recomputed per frame; undated rasters never change.
      const timeless = (def.kind === 'deck' && def.tickMs) || (def.kind === 'raster' && !def.dated && !def.historyLimitMs);
      if (!timeless) enable(id);
      else setStatus(id, { note: unavailable(def) });
    }
    rebuild();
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
renderLegend();
LAYERS.forEach((l) => renderStatus(l.id));
renderTimeLabel();
renderClock();
