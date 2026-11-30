import type { Ctx, RasterDef } from './types';
import { legendRamp } from './util';

// Lightning, from two free WMS services that between them cover most of the world's storms:
//  - EUMETSAT's MTG Lightning Imager (geostationary camera at 0°): Europe, Africa, the Atlantic,
//    the Middle East and eastern South America. 5-minute frames, archived since 30 May 2025.
//  - NOAA nowCOAST lightning strike density (ground networks NLDN + GLD360): the Americas, the
//    Pacific east of 110°E and the Atlantic, 25°S–80°N. 15-minute frames, last ~4 hours only.
// Neither covers South/East Asia and the Indian Ocean well (no free near-real-time source there).

const MIN = 60_000;
const WORLD = '{bbox-epsg-3857}';

/** WMS GetMap tile URL in web mercator for MapLibre's `{bbox-epsg-3857}` substitution. */
export function wmsTile(base: string, layer: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetMap', layers: layer, styles: '',
    crs: 'EPSG:3857', width: '256', height: '256', format: 'image/png', transparent: 'true', ...extra,
  });
  // URLSearchParams would escape the braces; MapLibre needs them literal.
  return `${base}?${q.toString()}&bbox=${WORLD}`;
}

/**
 * The frame to ask for: the selected time snapped down to the product's cadence, or, when live,
 * no TIME (the server's latest) plus a cache-busting bucket so refreshes fetch new tiles.
 */
export function frameParams(ctx: Ctx, stepMs: number, now = Date.now()): Record<string, string> {
  if (ctx.time) return { time: new Date(Math.floor(ctx.time.getTime() / stepMs) * stepMs).toISOString().slice(0, 19) + 'Z' };
  return { _: String(Math.floor(now / stepMs)) };
}

const EUMETVIEW = 'https://view.eumetsat.int/geoserver/wms';
const NOWCOAST = 'https://nowcoast.noaa.gov/geoserver/ows';

export const LIGHTNING_LAYERS: RasterDef[] = [
  {
    id: 'lightning-mtg', name: 'Lightning (Europe, Africa, Atlantic)', group: 'Weather', kind: 'raster',
    desc: 'Flashes seen from orbit by the MTG Lightning Imager, accumulated over 5 minutes (cloud and ground flashes). Yellow = a single flash, dark red = 20+.',
    source: { label: 'EUMETSAT EUMETView (MTG LI AFA)', url: 'https://view.eumetsat.int/' },
    maxzoom: 8, opacity: 0.95, refreshMs: 5 * MIN,
    historyStart: '2025-05-30T15:00:00Z', history: '5-minute frames since 30 May 2025.',
    legend: legendRamp(['#fff7bc', '#fdb54a', '#f2602b', '#b5122d', '#67001f'], ['1 flash', '10', '20+ / 5 min']),
    tiles: (ctx) => [wmsTile(EUMETVIEW, 'mtg_fd:li_afa', frameParams(ctx, 5 * MIN))],
  },
  {
    id: 'lightning-americas', name: 'Lightning (Americas, Pacific)', group: 'Weather', kind: 'raster',
    desc: 'Lightning strike density over 15 minutes from ground networks (NLDN, GLD360), 8 km cells, 25°S–80°N from 110°E east to 0°.',
    source: { label: 'NOAA nowCOAST', url: 'https://nowcoast.noaa.gov/' },
    maxzoom: 8, opacity: 0.9, refreshMs: 15 * MIN,
    historyLimitMs: 4 * 3600_000, history: '15-minute frames, the last 4 hours only.',
    legend: legendRamp(['#9ea0ff', '#36c', '#0c0', '#ff0', '#f90', '#f00', '#c0c', '#fff'], ['0.5', 'strikes/km²/min ×10³', '650+']),
    tiles: (ctx) => [wmsTile(NOWCOAST, 'lightning_detection:ldn_lightning_strike_density', frameParams(ctx, 15 * MIN))],
  },
];
