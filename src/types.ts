import type { Layer } from '@deck.gl/core';

export type RGBA = [number, number, number, number];

/** Shared, read-only view of app state handed to layer code. */
export interface Ctx {
  /** Imagery date, YYYY-MM-DD (UTC). Drives dated raster layers. */
  date: string;
  /** Selected historical time, or null when following live data. */
  time: Date | null;
  /** The moment being shown: the selected time, or the wall clock when live. */
  now: Date;
  /** Currently selected object, if any, for highlight/track rendering. */
  selection: { layer: string; id: string | number } | null;
  select: (layer: string, id: string | number | null) => void;
}

/** A single dot, for the d3 "atlas" renderer. */
export interface AtlasPoint {
  lon: number;
  lat: number;
  color: RGBA;
  size: number;
}

interface BaseDef {
  id: string;
  name: string;
  group: string;
  /** One-line description + attribution shown in the panel. */
  desc: string;
  source: { label: string; url: string };
  defaultOn?: boolean;
  /** Small HTML legend snippet. */
  legend?: string;
  /** Has no history at all (hidden when a past time is selected). */
  liveOnly?: boolean;
  /** How far back history goes, in ms from now. Unset = as far as you like. */
  historyLimitMs?: number;
  /** One line on what history this layer offers, shown in the panel. */
  history?: string;
}

export interface RasterDef extends BaseDef {
  kind: 'raster';
  /** Tile URL templates; called again when the imagery date changes. */
  tiles: (ctx: Ctx) => string[] | Promise<string[]>;
  maxzoom: number;
  opacity?: number;
  dated?: boolean;
  /** Re-resolve tiles on this interval (e.g. radar frames). */
  refreshMs?: number;
}

export interface DeckDef<T = any> extends BaseDef {
  kind: 'deck';
  load: (ctx: Ctx) => Promise<T>;
  /** Re-fetch interval. */
  refreshMs?: number;
  /** Re-render interval without re-fetching (e.g. satellite propagation). */
  tickMs?: number;
  render: (data: T, ctx: Ctx) => Layer | Layer[] | null;
  /** Point summary used by the atlas (alternate projection) view. */
  atlas?: (data: T, ctx: Ctx) => Iterable<AtlasPoint>;
  /** Short status text, e.g. "8,412 aircraft". */
  count?: (data: T) => string;
}

/** Animated wind particles from the relay's GFS endpoint. Only one at a time. */
export interface WindDef extends BaseDef {
  kind: 'wind';
  level: 'surface' | '850' | '500' | '250';
  refreshMs?: number;
}

export type LayerDef = RasterDef | DeckDef | WindDef;
