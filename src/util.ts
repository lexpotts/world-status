import { GIBS_DATED } from '../shared/gibs-layers.mjs';
import { PALETTES } from './legends.gen';
// Small helpers shared by the layer modules (kept separate to avoid import cycles).
import type { Ctx, RGBA } from './types';

export const fmt = (n: number) => n.toLocaleString('en-US');

export async function json<T = any>(url: string): Promise<T> {
  // The relay (/api) is local and does its own caching; always ask it so a note like
  // "needs API key" disappears as soon as the key is added. Other hosts use normal HTTP caching.
  const res = await fetch(url, url.startsWith('/api/') ? { cache: 'no-cache' } : undefined);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Linear color interpolation through value stops. */
export function ramp(stops: [number, RGBA][], v: number): RGBA {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i];
    if (v <= b) {
      const [a, ca] = stops[i - 1];
      const t = (v - a) / (b - a);
      return ca.map((x, k) => Math.round(x + (cb[k] - x) * t)) as RGBA;
    }
  }
  return stops[stops.length - 1][1];
}

export const legendRamp = (stops: string[], labels: string[]) =>
  `<div class="ramp" style="background:linear-gradient(90deg,${stops.join(',')})"></div>` +
  `<div class="ramp-labels">${labels.map((l) => `<span>${l}</span>`).join('')}</div>`;

/** Legend for a raster drawn in someone else's palette (generated: scripts/gen-legends.mjs). */
export const paletteLegend = (key: string) => {
  const p = PALETTES[key];
  if (!p) throw new Error(`no palette ${key}; add it to scripts/gen-legends.mjs`);
  return legendRamp(p.stops, p.labels);
};

/** NASA GIBS daily WMTS tiles in web mercator. */
export const gibs = (layer: string, tms: string, ext: 'jpg' | 'png', date?: string) => (ctx: Ctx) => [
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${date ?? ctx.date}/${tms}/{z}/{y}/{x}.${ext}`,
];
/** A dated GIBS layer by app layer id: asks for the day it really has (see coverage.ts). */
export const gibsDaily = (id: string, ext: 'jpg' | 'png') => (ctx: Ctx) => {
  const [layer, level] = ctx.imageSource?.(id) ?? GIBS_DATED[id];
  return gibs(layer, `GoogleMapsCompatible_Level${level}`, ext, ctx.imageDay?.(id))(ctx);
};
export const GIBS_SRC = { label: 'NASA GIBS / Worldview', url: 'https://worldview.earthdata.nasa.gov' };

/** deck.gl text at 10 to 13 px: its defaults (letters drawn at 64 px, sharp edges) turn to specks when shrunk that far. */
export const SMALL_TEXT = { sdf: true, fontSize: 32, buffer: 6, radius: 12, cutoff: 0.18, smoothing: 0.16 };
