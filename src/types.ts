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
  /** Globe view: things can be drawn in space around the Earth. */
  globe?: boolean;
  /** Newest (live) or selected day a dated NASA GIBS layer has, YYYY-MM-DD; undefined = not known. */
  imageDay?: (appLayer: string) => string | undefined;
  /** The GIBS product that has that day: [layer, tile matrix level, stand-in satellite's name]. */
  imageSource?: (appLayer: string) => [string, number, string?];
  /** Loaded data of another layer (if enabled and loaded). */
  layerData: (id: string) => unknown;
}

/** A line for the Atlas renderer (drawn as a geographic LineString, so it follows the projection). */
export interface AtlasLine { coords: [number, number][]; color: RGBA; width: number }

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
  /** First moment the archive has (ISO), for archives that started on a fixed date. */
  historyStart?: string;
  /** One line on what history this layer offers, shown in the panel. */
  history?: string;
}

export interface RasterDef extends BaseDef {
  kind: 'raster';
  /** Tile URL templates; called again when the imagery date changes. May instead return a
   *  `{ unavailable, short }` note (e.g. missing API key), shown in grey instead of an error. */
  tiles: (ctx: Ctx) => string[] | Promise<string[] | { unavailable: string; short?: string }>;
  maxzoom: number;
  opacity?: number;
  dated?: boolean;
  /** Re-resolve tiles on this interval (e.g. radar frames). */
  refreshMs?: number;
  /** Treat each URL as its own stacked layer (e.g. GOES-East + GOES-West + Himawari). */
  composite?: boolean;
  tileSize?: number;
}

export interface DeckDef<T = any> extends BaseDef {
  kind: 'deck';
  load: (ctx: Ctx) => Promise<T>;
  /** Re-fetch interval. */
  refreshMs?: number;
  /** Re-render interval without re-fetching (e.g. satellite propagation). */
  tickMs?: number;
  /** Reload when the selected time changes even though it also re-renders on a tick (satellites). */
  timeAware?: boolean;
  render: (data: T, ctx: Ctx) => Layer | Layer[] | null;
  /** Draws nothing on the map, only its card: no opacity or stacking controls, no legend box. */
  cardOnly?: boolean;
  /** Point summary used by the atlas (alternate projection) view. */
  atlas?: (data: T, ctx: Ctx) => Iterable<AtlasPoint>;
  /** Lines for the atlas view (grid, plate boundaries). */
  atlasLines?: (data: T, ctx: Ctx) => AtlasLine[];
  /** Short status text, e.g. "8,412 aircraft". */
  count?: (data: T, now: number) => string;
  /** Hover text for picked objects (HTML). */
  tooltip?: (object: any, data: T, now: number) => string | null;
  /** A small dashboard card (HTML) shown while the layer is on. */
  card?: (data: T, ctx: Ctx) => string;
}

/** A regular lat/lon grid drawn as a colored image (GFS temperature, wind speed). */
export interface FieldGrid {
  nx: number; ny: number; lo1: number; la1: number; dx: number; dy: number;
  values: Float32Array;
  validTime?: number; refTime?: number; forecastHour?: number;
}
export interface FieldDef extends BaseDef {
  kind: 'field';
  load: (ctx: Ctx) => Promise<FieldGrid>;
  /** Value → color stops. */
  stops: [number, RGBA][];
  opacity?: number;
  refreshMs?: number;
  count?: (g: FieldGrid) => string;
}

/** Terrain from elevation tiles: shaded color relief, or real 3D terrain. */
export interface DemDef extends BaseDef {
  kind: 'dem';
  mode: 'relief' | 'terrain3d';
}

/** Animated wind particles from the relay's GFS endpoint. Only one at a time. */
export interface WindDef extends BaseDef {
  kind: 'wind';
  level: 'surface' | '850' | '500' | '250';
  refreshMs?: number;
}

/** Shows/hides part of the base map style itself (borders, names, roads). */
export interface BasemapDef extends BaseDef {
  kind: 'basemap';
  /** Style layers to toggle: matched by vector source-layer and/or layer type. */
  sourceLayers?: string[];
  types?: string[];
}

export type LayerDef = RasterDef | DeckDef | WindDef | FieldDef | DemDef | BasemapDef;
