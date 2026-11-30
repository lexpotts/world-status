// Country and state borders. The base map's own are thin dark grey, sit under every data layer, and
// leave out states until zoom 6 although the tiles have them from zoom 2–3. These replace them: light
// lines with a dark edge (readable on dark ground and bright imagery), drawn above the data layers and
// below the place names.
import type { LineLayerSpecification } from 'maplibre-gl';

/** Vector source-layer holding the borders; the "Country & state borders" switch matches on it. */
export const BORDER_SOURCE_LAYER = 'boundaries';
/** Base map layers these replace. */
export const REPLACED_BORDERS = ['boundary_state', 'boundary_country_outline', 'boundary_country_inner'];
/** State borders start fading in here. */
export const STATE_MIN_ZOOM = 2;
/** Lowest border layer: data layers go directly below it. */
export const BORDERS_BOTTOM = 'ws-border-state-edge';

type Stops = [zoom: number, value: number][];
const byZoom = (stops: Stops) => ['interpolate', ['linear'], ['zoom'], ...stops.flat()] as any;
const STATE_WIDTH: Stops = [[2, 0.7], [4, 1.1], [7, 1.5], [10, 2]];
const COUNTRY_WIDTH: Stops = [[0, 0.8], [3, 1.4], [6, 2], [10, 2.8]];
/** The dark edge shows this many pixels in total around the line. */
const EDGE = 1.8;
const wider = (stops: Stops): Stops => stops.map(([z, w]) => [z, w + EDGE]);

const COUNTRY = ['==', ['get', 'kind_detail'], 2];
// "Macroregions" stand in for states in some countries when zoomed out, as in the base map.
const STATE = ['any', ['==', ['get', 'kind_detail'], 4], ['all', ['==', ['get', 'kind'], 'macroregion'], ['<', ['zoom'], 6]]];

/** Border layers, bottom → top, reading from the given vector source. */
export function borderLayers(source: string): LineLayerSpecification[] {
  const line = (id: string, filter: any, color: string, width: Stops, opacity: Stops, minzoom = 0): LineLayerSpecification => ({
    id, type: 'line', source, 'source-layer': BORDER_SOURCE_LAYER, minzoom, filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': byZoom(width), 'line-opacity': byZoom(opacity) },
  });
  return [
    line(BORDERS_BOTTOM, STATE, '#05080f', wider(STATE_WIDTH), [[2, 0], [3, 0.35], [5, 0.5]], STATE_MIN_ZOOM),
    line('ws-border-state', STATE, '#d3ddec', STATE_WIDTH, [[2, 0.4], [3, 0.75], [5, 0.9]], STATE_MIN_ZOOM),
    line('ws-border-country-edge', COUNTRY, '#05080f', wider(COUNTRY_WIDTH), [[0, 0.45], [4, 0.65]]),
    line('ws-border-country', COUNTRY, '#f2f5fb', COUNTRY_WIDTH, [[0, 0.8], [4, 0.95]]),
  ];
}
