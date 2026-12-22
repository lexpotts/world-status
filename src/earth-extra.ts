// Layers added in the second wave: aurora + space weather, volcanoes + lava,
// temperature, sea ice + ice flow, more imagery, geophysics and terrain.
import { IconLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Ctx, DeckDef, DemDef, FieldDef, FieldGrid, LayerDef, RasterDef, RGBA } from './types';
import { esc, fmt, gibs, GIBS_SRC, json, legendRamp, paletteLegend, ramp } from './util';

const DAY = 86400_000;
const rgb = (c: RGBA) => `rgb(${c[0]},${c[1]},${c[2]})`;
const iso = (t: number) => new Date(t).toISOString();
/** Last item with t <= target (rows sorted by t at index 0). */
export function at<T extends [number, ...unknown[]]>(rows: T[], target: number, maxGapMs = Infinity): T | null {
  let best: T | null = null;
  for (const r of rows) { if (r[0] <= target) best = r; else break; }
  return best && target - best[0] <= maxGapMs ? best : null;
}
/** Tiny inline SVG sparkline. */
function spark(values: (number | null)[], opts: { w?: number; h?: number; color?: string; marker?: number; ref?: (number | null)[]; min?: number; max?: number } = {}) {
  const w = opts.w ?? 240, h = opts.h ?? 40;
  const all = [...values, ...(opts.ref ?? [])].filter((v): v is number => v != null && Number.isFinite(v));
  if (!all.length) return '';
  const lo = opts.min ?? Math.min(...all), hi = opts.max ?? Math.max(...all);
  const n = Math.max(values.length, opts.ref?.length ?? 0);
  const x = (i: number) => (i / Math.max(1, n - 1)) * w;
  const y = (v: number) => h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4);
  const line = (vs: (number | null)[]) => vs.map((v, i) => (v == null ? '' : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="100%" height="${h}">` +
    (opts.ref ? `<polyline fill="none" stroke="var(--dim)" stroke-dasharray="3 3" stroke-width="1" points="${line(opts.ref)}"/>` : '') +
    `<polyline fill="none" stroke="${opts.color ?? 'var(--accent)'}" stroke-width="1.5" points="${line(values)}"/>` +
    (opts.marker != null ? `<line x1="${x(opts.marker)}" x2="${x(opts.marker)}" y1="0" y2="${h}" stroke="var(--hist)" stroke-width="1"/>` : '') +
    `</svg>`;
}

// ============================================================== aurora
type AuroraCell = [number, number, number];
const AURORA_RAMP: [number, RGBA][] = [[5, [40, 255, 120, 60]], [20, [80, 255, 120, 150]], [50, [230, 255, 80, 200]], [80, [255, 80, 120, 230]]];
const aurora: DeckDef<{ observed: string; forecast: string; cells: AuroraCell[] }> = {
  id: 'aurora', name: 'Aurora forecast (northern & southern lights)', group: 'Space', kind: 'deck', defaultOn: false,
  desc: 'Probability of visible aurora overhead in the next ~30–90 minutes, from the OVATION model driven by live solar wind.',
  source: { label: 'NOAA SWPC OVATION', url: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast' },
  legend: legendRamp(AURORA_RAMP.map(([, c]) => rgb(c)), ['5%', '20%', '50%', '80%+']),
  history: 'NOAA keeps no archive; the relay saves a forecast every 30 min while it runs (kept 30 days).',
  refreshMs: 10 * 60_000,
  // Via the relay, which records each forecast as it fetches it.
  load: (ctx) => json(`/api/aurora${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d) => `for ${d.forecast.slice(11, 16)} UTC`,
  render: (d) =>
    new ScatterplotLayer<AuroraCell>({
      id: 'aurora', data: d.cells, pickable: true,
      getPosition: (c) => [c[0], c[1]],
      getRadius: 62_000, radiusUnits: 'meters', radiusMinPixels: 1.5,
      getFillColor: (c) => ramp(AURORA_RAMP, c[2]),
    }),
  tooltip: (c: AuroraCell) => `<b>Aurora ${c[2]}%</b><br><span class="dim">chance of aurora overhead</span>`,
  atlas: function* (d) { for (const c of d.cells) yield { lon: c[0], lat: c[1], color: ramp(AURORA_RAMP, c[2]), size: 2.2 }; },
};

// ============================================================== space weather card
interface SpaceWx { kp: [number, number][]; scales: { R: number; S: number; G: number } | null; wind: [number, number, number][]; mag: [number, number, number][]; xray: [number, number][] }
export const flareClass = (f: number) => {
  const [c, base] = f >= 1e-4 ? ['X', 1e-4] : f >= 1e-5 ? ['M', 1e-5] : f >= 1e-6 ? ['C', 1e-6] : f >= 1e-7 ? ['B', 1e-7] : ['A', 1e-8];
  return `${c}${(f / (base as number)).toFixed(1)}`;
};
const kpColor = (k: number) => (k >= 7 ? '#ff4d6d' : k >= 5 ? '#ff9f43' : k >= 4 ? '#ffd166' : '#5ad17a');
const spaceWeather: DeckDef<SpaceWx & { archived?: boolean }> = {
  id: 'spacewx', name: 'Space weather dashboard', group: 'Space', kind: 'deck', defaultOn: false,
  desc: 'Geomagnetic Kp index, solar wind from the L1 monitors, solar X-ray flares and the NOAA storm scales.',
  source: { label: 'NOAA SWPC', url: 'https://www.swpc.noaa.gov' },
  history: 'NOAA keeps 1-7 days; the relay archives Kp, solar wind, IMF and X-rays from when it first ran (kept forever).',
  refreshMs: 5 * 60_000,
  load: (ctx) => json(`/api/spaceweather${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d) => (d.kp.length ? `Kp ${d.kp[d.kp.length - 1][1].toFixed(1)}` : 'no Kp'),
  render: () => null,
  card: (d, ctx) => {
    const T = ctx.now.getTime();
    const kp = at(d.kp, T, 12 * 3600_000); // NOAA's planetary Kp lags a few hours
    const w = at(d.wind, T, 30 * 60_000), m = at(d.mag, T, 30 * 60_000), x = at(d.xray, T, 30 * 60_000);
    const recent = d.kp.filter((r) => r[0] <= T && r[0] > T - 3 * DAY);
    const bars = recent.map((r) => `<i style="height:${Math.max(2, (r[1] / 9) * 100)}%;background:${kpColor(r[1])}" title="${iso(r[0]).slice(5, 16).replace('T', ' ')} Kp ${r[1]}"></i>`).join('');
    const sc = d.scales && !ctx.time
      ? `<div class="scales">${(['R', 'S', 'G'] as const).map((k) => `<span class="sc sc${d.scales![k]}" title="${{ R: 'Radio blackouts', S: 'Solar radiation storms', G: 'Geomagnetic storms' }[k]}">${k}${d.scales![k]}</span>`).join('')}</div>` : '';
    return `<h4>Space weather ${sc}</h4>
      <div class="kv"><span>Kp index</span><b style="color:${kp ? kpColor(kp[1]) : 'inherit'}">${kp ? kp[1].toFixed(1) : '—'}</b></div>
      <div class="kpbars">${bars}</div><div class="ramp-labels"><span>-3 d</span><span>Kp (3-hourly)</span><span>now</span></div>
      <div class="kv"><span>Solar wind</span><b>${w ? `${Math.round(w[1])} km/s · ${w[2]?.toFixed(1)} p/cm³` : '—'}</b></div>
      <div class="kv"><span>IMF Bt / Bz</span><b>${m ? `${m[1].toFixed(1)} / <span style="color:${m[2] < -5 ? '#ff9f43' : 'inherit'}">${m[2].toFixed(1)}</span> nT` : '—'}</b></div>
      <div class="kv"><span>X-ray flux</span><b>${x ? flareClass(x[1]) : '—'}</b></div>
      <p class="dim small">Southward Bz (negative) and fast wind drive aurora. Kp ≥ 5 is a geomagnetic storm.</p>`;
  },
};

// ============================================================== volcanoes
export type Volcano = [number, string, number, number, string, number | null, string];
export type Eruption = [number, number, number | null, number | null];
export interface VolcanoData { volcanoes: Volcano[]; eruptions: Eruption[]; byNum: Map<number, Eruption[]> }
type VStatus = 'erupting' | 'recent' | 'holocene';
export function volcanoStatus(d: VolcanoData, v: Volcano, T: number): { s: VStatus; e?: Eruption } {
  const es = d.byNum.get(v[0]) ?? [];
  let recent: Eruption | undefined;
  for (const e of es) {
    if (e[1] > T) continue;
    if (e[2] == null || e[2] >= T) return { s: 'erupting', e };
    if (T - e[2] < 365 * DAY && (!recent || e[2] > recent[2]!)) recent = e;
  }
  return recent ? { s: 'recent', e: recent } : { s: 'holocene' };
}
const V_COLORS: Record<VStatus, RGBA> = { erupting: [255, 60, 40, 255], recent: [255, 160, 60, 230], holocene: [170, 150, 140, 170] };
const TRIANGLE = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><path fill="white" stroke="black" stroke-width="5" d="M32 6 60 58H4z"/></svg>');
const loadVolcanoes = async (): Promise<VolcanoData> => {
  const d = await json<{ volcanoes: Volcano[]; eruptions: Eruption[] }>('/api/volcanoes');
  const byNum = new Map<number, Eruption[]>();
  for (const e of d.eruptions) (byNum.get(e[0]) ?? byNum.set(e[0], []).get(e[0])!).push(e);
  return { ...d, byNum };
};
const volcanoes: DeckDef<VolcanoData> = {
  id: 'volcanoes', name: 'Volcanoes (erupting & Holocene)', group: 'Volcanoes', kind: 'deck', defaultOn: true,
  desc: 'All ~1,200 volcanoes active in the last 12,000 years. Red = erupting at the selected time, orange = erupted within the past year.',
  source: { label: 'Smithsonian Global Volcanism Program', url: 'https://volcano.si.edu' },
  legend: `<div class="chips"><span><i style="background:${rgb(V_COLORS.erupting)}"></i>erupting</span><span><i style="background:${rgb(V_COLORS.recent)}"></i>past year</span><span><i style="background:${rgb(V_COLORS.holocene)}"></i>Holocene</span></div>`,
  history: 'Eruption status back to 1960. The catalog is updated weekly, so the newest eruptions can lag.',
  refreshMs: 6 * 3600_000,
  load: loadVolcanoes,
  count: (d) => `${d.volcanoes.length} volcanoes`,
  render: (d, ctx) => {
    const T = ctx.now.getTime();
    const rows = d.volcanoes.map((v) => ({ v, ...volcanoStatus(d, v, T) }));
    rows.sort((a, b) => (a.s === b.s ? 0 : a.s === 'holocene' ? -1 : b.s === 'holocene' ? 1 : a.s === 'recent' ? -1 : 1));
    return new IconLayer<(typeof rows)[number]>({
      id: 'volcanoes', data: rows, pickable: true,
      iconAtlas: TRIANGLE, iconMapping: { i: { x: 0, y: 0, width: 64, height: 64, mask: true } }, getIcon: () => 'i',
      getPosition: (r) => [r.v[2], r.v[3]],
      getSize: (r) => (r.s === 'erupting' ? 16 : r.s === 'recent' ? 12 : 8),
      getColor: (r) => V_COLORS[r.s],
      updateTriggers: { getColor: Math.floor(T / DAY), getSize: Math.floor(T / DAY) },
      onClick: ({ object }) => object && window.open(`https://volcano.si.edu/volcano.cfm?vn=${object.v[0]}`, '_blank', 'noopener'),
    });
  },
  tooltip: (r: { v: Volcano; s: VStatus; e?: Eruption }) => {
    const v = r.v;
    const since = r.e ? new Date(r.e[1]).toISOString().slice(0, 10) : null;
    return `<b>${esc(v[1])}</b> <span class="dim">${esc(v[6])}</span><br>${esc(v[4])}<br>` +
      (r.s === 'erupting' ? `<span style="color:#ff6b5a">Erupting since ${since}</span>${r.e?.[3] != null ? ` · VEI ${r.e[3]}` : ''}` :
        r.s === 'recent' ? `Eruption ended ${new Date(r.e![2]!).toISOString().slice(0, 10)}` :
          `Last eruption: ${v[5] == null ? 'unknown' : v[5] < 0 ? `${-v[5]} BCE` : v[5]}`) +
      `<br><span class="dim">click for GVP page</span>`;
  },
  atlas: function* (d, ctx) {
    const T = ctx.now.getTime();
    for (const v of d.volcanoes) { const s = volcanoStatus(d, v, T).s; yield { lon: v[2], lat: v[3], color: V_COLORS[s], size: s === 'holocene' ? 2.5 : 5 }; }
  },
};

// Fire hotspots within 20 km of a volcano: lava flows, lava lakes, domes.
type Hot = [number, number, number, number, string, string, string];
interface LavaData { hot: (Hot & { vn?: string })[]; names: string[] }
const haversineKm = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180, dLat = (c - a) * r, dLon = (d - b) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const lava: DeckDef<{ hot: [number, number, number, string, string][]; volcanoesHit: number }> = {
  id: 'lava', name: 'Lava & volcanic heat', group: 'Volcanoes', kind: 'deck', defaultOn: true,
  desc: 'Satellite thermal hotspots within 20 km of a volcano — active lava flows, lava lakes and growing domes.',
  source: { label: 'NASA FIRMS × Smithsonian GVP', url: 'https://firms.modaps.eosdis.nasa.gov' },
  legend: legendRamp(['#ffd36b', '#ff7a1a', '#ff2a00'], ['warm', '', 'hot (FRP)']),
  history: 'Same as active fires: 7 days free, older with FIRMS_MAP_KEY.',
  refreshMs: 30 * 60_000,
  load: async (ctx) => {
    const [fires, vol] = await Promise.all([
      json(ctx.time ? `/api/fires?date=${ctx.date}` : '/api/fires?source=viirs'),
      loadVolcanoes(),
    ]);
    if (fires.unavailable) return fires;
    // Bucket volcanoes by 1° cell so each hotspot only checks its neighbours.
    const grid = new Map<string, Volcano[]>();
    for (const v of vol.volcanoes) { const k = `${Math.floor(v[2])},${Math.floor(v[3])}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(v); }
    const hot: [number, number, number, string, string][] = [];
    const hit = new Set<string>();
    for (const f of fires.rows as Hot[]) {
      let near: Volcano | null = null;
      for (let dx = -1; dx <= 1 && !near; dx++) for (let dy = -1; dy <= 1 && !near; dy++) {
        for (const v of grid.get(`${Math.floor(f[0]) + dx},${Math.floor(f[1]) + dy}`) ?? []) {
          if (haversineKm(f[1], f[0], v[3], v[2]) <= 20) { near = v; break; }
        }
      }
      if (near) { hot.push([f[0], f[1], f[2], near[1], f[5]]); hit.add(near[1]); }
    }
    return { hot, volcanoesHit: hit.size };
  },
  count: (d) => `${fmt(d.hot.length)} hotspots · ${d.volcanoesHit} volcanoes`,
  render: (d) => new ScatterplotLayer({
    id: 'lava', data: d.hot, pickable: true, stroked: true,
    getPosition: (h: any) => [h[0], h[1]],
    getRadius: (h: any) => 3 + Math.min(8, Math.sqrt(h[2]) / 2), radiusUnits: 'pixels',
    getFillColor: (h: any) => (h[2] > 100 ? [255, 42, 0, 230] : h[2] > 20 ? [255, 122, 26, 220] : [255, 211, 107, 200]),
    getLineColor: [60, 0, 0, 200], lineWidthMinPixels: 1,
  }),
  tooltip: (h: any) => `<b>Volcanic heat · ${esc(h[3])}</b><br>${h[2].toFixed(1)} MW radiative power<br><span class="dim">${esc(h[4].slice(0, 13))}:${esc(h[4].slice(13))} UTC</span>`,
  atlas: function* (d) { for (const h of d.hot) yield { lon: h[0], lat: h[1], color: [255, 80, 20, 255], size: 3 }; },
};

// ============================================================== temperature
const T_STOPS: [number, RGBA][] = [
  [-40, [90, 0, 160, 255]], [-25, [40, 60, 220, 255]], [-10, [60, 160, 255, 255]], [0, [200, 240, 255, 255]],
  [10, [120, 220, 120, 255]], [20, [250, 230, 90, 255]], [30, [255, 140, 40, 255]], [40, [210, 30, 30, 255]], [48, [120, 0, 40, 255]],
];
const tLegend = legendRamp(T_STOPS.map(([, c]) => rgb(c)), ['-40°C', '-10', '10', '30', '45°C']);
const gfsT2m: FieldDef = {
  id: 't2m', name: 'Air temperature 2 m (GFS, live)', group: 'Temperature', kind: 'field',
  desc: 'Near-surface air temperature from the latest GFS model run, nearest 3-hour step. Follows the time control.',
  source: { label: 'NOAA GFS via NOMADS', url: 'https://nomads.ncep.noaa.gov' },
  legend: tLegend, stops: T_STOPS, opacity: 0.7, refreshMs: 30 * 60_000,
  history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days) since the relay first ran. For older dates use the AIRS or MERRA-2 layers.',
  load: async (ctx) => {
    const g = await json(`/api/gfs-t2m${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`);
    if (g.unavailable) return g;
    return { ...g, values: Float32Array.from(g.values, (v: number) => v * g.scale) };
  },
  count: (g) => `GFS ${new Date(g.refTime!).toISOString().slice(11, 13)}Z +${g.forecastHour}h`,
};
// Below 220 Dobson units counts as "ozone hole"; the colors break there.
const OZONE_STOPS: [number, RGBA][] = [
  [100, [90, 0, 90, 255]], [180, [150, 30, 200, 255]], [219, [110, 80, 255, 255]], [221, [40, 150, 230, 255]], [270, [40, 200, 200, 255]],
  [320, [90, 210, 110, 255]], [380, [250, 220, 80, 255]], [450, [250, 130, 50, 255]], [520, [220, 40, 50, 255]],
];
const ozone: FieldDef = {
  id: 'ozone', name: 'Ozone layer (GFS, live)', group: 'Air quality', kind: 'field',
  desc: 'All the ozone overhead, most of it 15–35 km up, where it blocks the Sun’s ultraviolet. In Dobson units: 300 is typical, under 220 counts as the ozone hole (Antarctica, about August to December). From NOAA’s weather model, which takes in satellite ozone readings, nearest 3-hour step.',
  source: { label: 'NOAA GFS via NOMADS', url: 'https://nomads.ncep.noaa.gov' },
  legend: legendRamp(OZONE_STOPS.map(([, c]) => rgb(c)), ['100', '220 = hole', '320', '520 DU']),
  stops: OZONE_STOPS, opacity: 0.6, refreshMs: 30 * 60_000,
  history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days). For older dates use the satellite ozone layer.',
  load: async (ctx) => {
    const g = await json(`/api/ozone${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`);
    if (g.unavailable) return g;
    return { ...g, values: Float32Array.from(g.values, (v: number) => v * g.scale) };
  },
  count: (g) => `GFS ${new Date(g.refTime!).toISOString().slice(11, 13)}Z +${g.forecastHour}h`,
};
const ozoneSat: RasterDef = {
  id: 'ozone-sat', name: 'Ozone layer (satellite, daily)', group: 'Air quality', kind: 'raster', dated: true,
  legend: paletteLegend('OMI_Ozone_DOAS_Total_Column'),
  desc: 'Total ozone measured by the OMI instrument on NASA’s Aura satellite: watch the Antarctic ozone hole open each September. Blank in polar night, since it needs sunlight. Published weeks late; live shows the newest day there is.',
  source: GIBS_SRC, maxzoom: 6, opacity: 0.7, historyStart: '2004-10-01T00:00:00Z', history: 'Daily since October 2004, except roughly the last month.',
  tiles: (ctx) => gibs('OMI_Ozone_DOAS_Total_Column', 'GoogleMapsCompatible_Level6', 'png', ctx.time ? undefined : 'default')(ctx),
};
const monthStart = (ctx: Ctx, lagMonths: number) => {
  const d = ctx.time ?? new Date(Date.now() - lagMonths * 31 * DAY);
  return `${d.toISOString().slice(0, 7)}-01`;
};
const temperatureRasters: RasterDef[] = [
  {
    id: 'lst', name: 'Land surface temperature (day)', group: 'Temperature', kind: 'raster', dated: true,
    legend: paletteLegend('MODIS_Terra_Land_Surface_Temp_Day'),
    desc: 'How hot the ground itself is (MODIS Terra, daytime pass) — urban heat islands, deserts, heatwaves.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.75, history: 'Daily since 2000.',
    tiles: gibs('MODIS_Terra_Land_Surface_Temp_Day', 'GoogleMapsCompatible_Level7', 'png'),
  },
  {
    id: 'airs-t', name: 'Surface air temperature (AIRS, daily)', group: 'Temperature', kind: 'raster', dated: true,
    legend: paletteLegend('AIRS_L3_Surface_Air_Temperature_Daily_Day'),
    desc: 'Satellite-retrieved near-surface air temperature, daytime orbit. Lags about 5 days.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.7, history: 'Daily since 2002.',
    tiles: gibs('AIRS_L3_Surface_Air_Temperature_Daily_Day', 'GoogleMapsCompatible_Level6', 'png'),
  },
  {
    id: 'merra-t', name: 'Air temperature (MERRA-2, monthly)', group: 'Temperature', kind: 'raster',
    legend: paletteLegend('MERRA2_2m_Air_Temperature_Monthly'),
    desc: 'Monthly mean 2 m air temperature from NASA’s MERRA-2 reanalysis — compare months and decades.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.7, dated: true, history: 'Monthly since 1980 (uses the selected month; live shows two months ago).',
    tiles: (ctx) => [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MERRA2_2m_Air_Temperature_Monthly/default/${monthStart(ctx, 2)}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`],
  },
];
interface TempSeries { months: [number, number][] }
const globalTemp: DeckDef<TempSeries> = {
  id: 'globaltemp', name: 'Global temperature anomaly', group: 'Temperature', kind: 'deck', defaultOn: false,
  desc: 'Monthly global land + ocean temperature compared with the 1901–2000 average (NOAAGlobalTemp). Shown as a chart.',
  source: { label: 'NOAA NCEI Climate at a Glance', url: 'https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series' },
  history: 'Monthly since 1850.',
  refreshMs: 24 * 3600_000,
  load: async () => {
    const y = new Date().getUTCFullYear();
    const d = await json(`https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series/globe/land_ocean/1/0/1850-${y}/data.json`);
    const months = Object.entries(d.data as Record<string, { departure?: number; anomaly?: number }>)
      .map(([k, v]) => [Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, 1), (v.departure ?? v.anomaly) as number] as [number, number])
      .filter((r) => Number.isFinite(r[1]));
    return { months };
  },
  count: (d) => { const l = d.months[d.months.length - 1]; return `${l[1] >= 0 ? '+' : ''}${l[1].toFixed(2)} °C`; },
  render: () => null,
  card: (d, ctx) => {
    const T = ctx.now.getTime();
    const cur = at(d.months, T) ?? d.months[d.months.length - 1];
    const idx = d.months.indexOf(cur);
    // Yearly means for a compact 1850→now chart.
    const years = new Map<number, number[]>();
    for (const [t, v] of d.months) { const y = new Date(t).getUTCFullYear(); (years.get(y) ?? years.set(y, []).get(y)!).push(v); }
    const ys = [...years.entries()].map(([y, v]) => [y, v.reduce((a, b) => a + b, 0) / v.length] as const);
    const curYear = new Date(cur[0]).getUTCFullYear();
    const sameMonth = d.months.filter((r) => new Date(r[0]).getUTCMonth() === new Date(cur[0]).getUTCMonth());
    const rank = [...sameMonth].sort((a, b) => b[1] - a[1]).findIndex((r) => r === cur) + 1;
    const label = new Date(cur[0]).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    void idx;
    return `<h4>Global temperature</h4>
      <div class="kv"><span>${label}</span><b style="color:${cur[1] > 0 ? '#ff8a5c' : '#6cb6ff'}">${cur[1] >= 0 ? '+' : ''}${cur[1].toFixed(2)} °C</b></div>
      <div class="kv"><span>vs 1901–2000 · rank</span><b>#${rank} warmest of ${sameMonth.length}</b></div>
      ${spark(ys.map(([, v]) => v), { color: '#ff8a5c', marker: ys.findIndex(([y]) => y === curYear) })}
      <div class="ramp-labels"><span>${ys[0][0]}</span><span>yearly mean anomaly</span><span>${ys[ys.length - 1][0]}</span></div>`;
  },
};

// ============================================================== ocean & ice
interface IceHemi { date: number; extent: number; median: number | null; recordLow: [number, number] | null; year: number; series: [number, number][]; medianCurve: (number | null)[] }
const seaIceCard: DeckDef<{ north: IceHemi; south: IceHemi }> = {
  id: 'seaice-card', name: 'Sea ice extent vs normal', group: 'Ocean & ice', kind: 'deck', defaultOn: false,
  desc: 'Daily Arctic and Antarctic sea ice extent compared with the 1981–2010 median and the record low for the same day. Shown as a chart.',
  source: { label: 'NSIDC Sea Ice Index', url: 'https://nsidc.org/data/seaice_index' },
  history: 'Daily since 1978.', refreshMs: 6 * 3600_000,
  load: (ctx) => json(`/api/seaice${ctx.time ? `?date=${ctx.date}` : ''}`),
  count: (d) => `${d.north.extent.toFixed(2)} / ${d.south.extent.toFixed(2)} M km²`,
  render: () => null,
  card: (d) => {
    const hemi = (name: string, h: IceHemi) => {
      const diff = h.median != null ? h.extent - h.median : null;
      const curve = Array.from({ length: 366 }, (_, i) => h.series.find((r) => r[0] === i)?.[1] ?? null);
      return `<div class="kv"><span>${name} · ${new Date(h.date).toISOString().slice(0, 10)}</span><b>${h.extent.toFixed(2)} M km²</b></div>
        <div class="kv small"><span>vs 1981–2010 median</span><b style="color:${diff != null && diff < 0 ? '#ff8a5c' : '#6cb6ff'}">${diff == null ? '—' : `${diff >= 0 ? '+' : ''}${diff.toFixed(2)} (${((diff / h.median!) * 100).toFixed(0)}%)`}</b></div>
        ${h.recordLow ? `<div class="kv small"><span>record low this day</span><b>${h.recordLow[1].toFixed(2)} (${h.recordLow[0]})</b></div>` : ''}
        ${spark(curve, { ref: h.medianCurve, color: '#6cb6ff', h: 34 })}`;
    };
    return `<h4>Sea ice extent</h4>${hemi('Arctic', d.north)}${hemi('Antarctic', d.south)}
      <p class="dim small">Blue: ${d.north.year} · dashed: 1981–2010 median.</p>`;
  },
};
const iceRasters: RasterDef[] = [
  {
    id: 'sea-ice', name: 'Sea ice concentration', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('GHRSST_L4_MUR_Sea_Ice_Concentration'),
    desc: 'Fraction of the sea surface covered by ice (GHRSST MUR analysis). Step through dates to watch it grow and melt.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.85, history: 'Daily since 2002.',
    tiles: gibs('GHRSST_L4_MUR_Sea_Ice_Concentration', 'GoogleMapsCompatible_Level7', 'png'),
  },
  {
    id: 'ice-velocity', name: 'Glacier & ice sheet flow speed', group: 'Ocean & ice', kind: 'raster',
    desc: 'How fast land ice moves (m/yr) — Greenland and Antarctic outlet glaciers, mountain glaciers. Multi-year mosaic.',
    source: { label: 'NASA MEaSUREs ITS_LIVE', url: 'https://its-live.jpl.nasa.gov' }, maxzoom: 9, opacity: 0.9,
    history: 'Fixed multi-year mosaic.',
    legend: legendRamp(['#ffffff', '#6cc7ff', '#3a6dff', '#b04cff', '#ff2a6d'], ['0', '', '', '', '1 km/yr+']),
    tiles: () => ['/api/tiles/itslive/{z}/{x}/{y}.png'],
  },
];

// ============================================================== volcanoes: gas
const so2: RasterDef = {
  id: 'so2', name: 'Volcanic SO₂ plumes', group: 'Volcanoes', kind: 'raster', dated: true,
  legend: paletteLegend('OMI_SO2_Middle_Troposphere'),
  desc: 'Sulfur dioxide in the middle troposphere (OMI) — tracks eruption plumes and degassing volcanoes.',
  source: GIBS_SRC, maxzoom: 6, opacity: 0.8, history: 'Daily since 2005.',
  tiles: gibs('OMI_SO2_Middle_Troposphere', 'GoogleMapsCompatible_Level6', 'png'),
};

// ============================================================== vessel traffic (Global Fishing Watch)
const vesselTraffic: RasterDef = {
  id: 'vessel-traffic', name: 'Vessel traffic worldwide (satellite AIS)', group: 'Movement', kind: 'raster', dated: true,
  desc: 'Where ships were over the 7 days ending at the selected date — all vessel types, including the open ocean, from satellite and coastal AIS. Brighter = busier. Data is about 4 days behind.',
  source: { label: 'Powered by Global Fishing Watch (non-commercial)', url: 'https://globalfishingwatch.org' },
  legend: legendRamp(['rgba(95,243,255,0.15)', 'rgba(95,243,255,0.55)', 'rgba(95,243,255,1)'], ['few', '', 'many vessels']),
  history: 'Weekly windows back to 2012; live shows the latest published week (~4 days ago).',
  maxzoom: 10, opacity: 1,
  tiles: async (ctx) => {
    const r = await json(`/api/gfw${ctx.time ? `?date=${ctx.date}` : ''}`);
    return r.unavailable ? r : [r.tiles];
  },
};

// ============================================================== imagery
/** GIBS sub-daily layers take a full timestamp; snap to the 10-minute cadence. */
const geoTime = (ctx: Ctx) => (ctx.time ? new Date(Math.floor(ctx.time.getTime() / 600_000) * 600_000).toISOString().slice(0, 19) + 'Z' : 'default');
const geoTiles = (layer: string, tms: string) => (ctx: Ctx) =>
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${geoTime(ctx)}/${tms}/{z}/{y}/{x}.png`;
const imagery: RasterDef[] = [
  {
    id: 'geo-ir', name: 'Geostationary infrared (every 10 min)', group: 'Imagery', kind: 'raster', composite: true,
    legend: paletteLegend('GOES-East_ABI_Band13_Clean_Infrared'),
    desc: 'Clouds day and night from GOES-East, GOES-West and Himawari (clean IR band 13). Covers the Americas, Pacific and East Asia.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.85, historyLimitMs: 80 * DAY, history: '10-minute frames, about the last 3 months.',
    tiles: (ctx) => [
      geoTiles('GOES-East_ABI_Band13_Clean_Infrared', 'GoogleMapsCompatible_Level6')(ctx),
      geoTiles('GOES-West_ABI_Band13_Clean_Infrared', 'GoogleMapsCompatible_Level6')(ctx),
      geoTiles('Himawari_AHI_Band13_Clean_Infrared', 'GoogleMapsCompatible_Level6')(ctx),
    ],
  },
  {
    id: 'geo-color', name: 'GOES GeoColor (Americas, 10 min)', group: 'Imagery', kind: 'raster', composite: true,
    desc: 'Near-true-color by day and city lights + low cloud by night, from GOES-East and GOES-West.',
    source: GIBS_SRC, maxzoom: 7, opacity: 1, historyLimitMs: 80 * DAY, history: '10-minute frames, about the last 3 months.',
    tiles: (ctx) => [
      geoTiles('GOES-West_ABI_GeoColor', 'GoogleMapsCompatible_Level7')(ctx),
      geoTiles('GOES-East_ABI_GeoColor', 'GoogleMapsCompatible_Level7')(ctx),
    ],
  },
  {
    id: 'truecolor-aqua', name: 'True color (MODIS Aqua, afternoon)', group: 'Imagery', kind: 'raster', dated: true,
    desc: 'Afternoon pass (13:30 local) — compare with Terra’s morning pass to see clouds and smoke move.',
    source: GIBS_SRC, maxzoom: 9, opacity: 1, history: 'Daily since 2002.',
    tiles: gibs('MODIS_Aqua_CorrectedReflectance_TrueColor', 'GoogleMapsCompatible_Level9', 'jpg'),
  },
  {
    id: 's2cloudless', name: 'Sentinel-2 cloudless (high-res)', group: 'Imagery', kind: 'raster',
    desc: 'Cloud-free 10 m mosaic of the whole land surface — zoom right in to towns and fields.',
    source: { label: 'Sentinel-2 cloudless 2023 by EOX (CC BY-NC-SA 4.0)', url: 'https://s2maps.eu' }, maxzoom: 15, opacity: 1,
    history: 'Fixed 2023 mosaic.',
    tiles: () => ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg'],
  },
  {
    id: 'bluemarble', name: 'Blue Marble (relief + bathymetry)', group: 'Imagery', kind: 'raster',
    desc: 'NASA’s cloud-free Earth with shaded relief and ocean-floor depth.',
    source: GIBS_SRC, maxzoom: 8, opacity: 1, history: 'Fixed mosaic (2004).',
    tiles: () => ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg'],
  },
];

// ============================================================== geophysics & terrain
const geophysics: (RasterDef | DemDef)[] = [
  {
    id: 'elevation', name: 'Elevation & bathymetry (shaded)', group: 'Geophysics', kind: 'dem', mode: 'relief',
    desc: 'Color-coded height of land and depth of the sea floor with hillshading, from global elevation tiles.',
    source: { label: 'Mapzen/AWS Terrain Tiles (SRTM, GEBCO, …)', url: 'https://registry.opendata.aws/terrain-tiles/' },
    legend: legendRamp(['#08306b', '#2171b5', '#9ecae1', '#2a7f3b', '#c9b26a', '#8c5a2b', '#ffffff'], ['-8 km', '', '0', '', '', '', '6 km']),
    history: 'Fixed dataset.',
  },
  {
    id: 'terrain3d', name: '3D terrain (tilt the map)', group: 'Geophysics', kind: 'dem', mode: 'terrain3d',
    desc: 'Raises mountains in 3D (1.5× exaggeration). Hold right-click or Ctrl and drag to tilt. Point layers stay at sea level.',
    source: { label: 'Mapzen/AWS Terrain Tiles', url: 'https://registry.opendata.aws/terrain-tiles/' },
    history: 'Fixed dataset.',
  },
  {
    id: 'magnetic', name: 'Magnetic anomaly (EMAG2v3)', group: 'Geophysics', kind: 'raster',
    desc: 'Variations in Earth’s crustal magnetic field at 4 km altitude — seafloor spreading stripes, ore bodies, old cratons.',
    source: { label: 'NOAA NCEI EMAG2v3', url: 'https://www.ncei.noaa.gov/products/earth-magnetic-model-anomaly-grid-2arc-minute' },
    maxzoom: 7, opacity: 0.8, history: 'Fixed dataset.',
    legend: legendRamp(['#2b3a99', '#5aa0ff', '#ffffff', '#ffb347', '#d1006e'], ['-200 nT', '', '0', '', '+200 nT']),
    tiles: () => ['https://gis.ngdc.noaa.gov/arcgis/rest/services/EMAG2v3/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png&transparent=true&f=image'],
  },
  {
    id: 'gravity', name: 'Gravity anomaly (free-air, oceans)', group: 'Geophysics', kind: 'raster',
    desc: 'Tiny differences in gravity measured by satellite altimetry — reveals seamounts, trenches and ridges hidden under the sea.',
    source: { label: 'Sandwell & Smith (Scripps), via ArcGIS Online', url: 'https://topex.ucsd.edu/grav_outreach/' },
    maxzoom: 8, opacity: 0.85, history: 'Fixed dataset.',
    legend: legendRamp(['#3a3ad0', '#4fd1e0', '#f3eea0', '#f59a5a', '#c0182a'], ['low', '', '0 mGal', '', 'high']),
    tiles: () => ['https://tiles.arcgis.com/tiles/88mIwDZh83jRAEnx/arcgis/rest/services/Sandwell_Free_Air_Gravity_Anomalies2/MapServer/tile/{z}/{y}/{x}'],
  },
];

// ============================================================== wind speed heatmap
const W_STOPS: [number, RGBA][] = [[0, [30, 40, 90, 255]], [5, [40, 120, 200, 255]], [10, [60, 200, 160, 255]], [15, [240, 220, 80, 255]], [22, [250, 130, 40, 255]], [30, [220, 40, 80, 255]], [45, [160, 40, 200, 255]]];
const windSpeed: FieldDef = {
  id: 'wind-speed', name: 'Wind speed (surface, colored)', group: 'Weather', kind: 'field',
  desc: 'Surface wind speed as a color field — pairs with the animated particles.',
  source: { label: 'NOAA GFS via NOMADS', url: 'https://nomads.ncep.noaa.gov' },
  legend: legendRamp(W_STOPS.map(([, c]) => rgb(c)), ['calm', '10', '20', '30', '45 m/s']),
  stops: W_STOPS, opacity: 0.6, refreshMs: 30 * 60_000,
  history: 'Live and the past ~10 days from NOAA; older times from the relay archive (every 6 h, kept 60 days) since the relay first ran.',
  load: async (ctx) => {
    const g = await json(`/api/wind?level=surface${ctx.time ? `&time=${ctx.time.toISOString()}` : ''}`);
    if (g.unavailable) return g;
    const values = new Float32Array(g.u.length);
    for (let i = 0; i < values.length; i++) values[i] = Math.hypot(g.u[i], g.v[i]) * g.scale;
    return { ...g, values } as FieldGrid;
  },
  count: (g) => `GFS ${new Date(g.refTime!).toISOString().slice(11, 13)}Z +${g.forecastHour}h`,
};

export const EXTRA_LAYERS: LayerDef[] = [
  vesselTraffic,
  aurora, spaceWeather,
  volcanoes, lava, so2,
  gfsT2m, ...temperatureRasters, globalTemp,
  seaIceCard, ...iceRasters,
  windSpeed, ozone, ozoneSat,
  ...imagery,
  ...geophysics,
];
