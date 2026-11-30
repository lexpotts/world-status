import { describe, expect, test } from 'vitest';
import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { borderLayers, BORDER_SOURCE_LAYER, BORDERS_BOTTOM, STATE_MIN_ZOOM } from '../../src/borders';
import { LAYERS } from '../../src/layers';

const layers = borderLayers('src');
const byId = (id: string) => layers.find((l) => l.id === id)!;
const shows = (id: string, zoom: number, properties: Record<string, unknown>) =>
  featureFilter(byId(id).filter as any).filter({ zoom } as any, { type: 2, properties } as any);

describe('country and state borders', () => {
  test('are valid MapLibre layers', () => {
    const style = { version: 8, sources: { src: { type: 'vector', tiles: ['https://example.com/{z}/{x}/{y}.mvt'] } }, layers };
    expect(validateStyleMin(style as any)).toEqual([]);
  });
  test('states show from far out, where the base map waited until zoom 6', () => {
    expect(STATE_MIN_ZOOM).toBeLessThanOrEqual(2);
    for (const id of ['ws-border-state-edge', 'ws-border-state']) {
      expect(byId(id).minzoom).toBe(STATE_MIN_ZOOM);
      for (const zoom of [2, 4, 8]) expect(shows(id, zoom, { kind: 'region', kind_detail: 4 })).toBe(true);
      expect(shows(id, 4, { kind: 'country', kind_detail: 2 })).toBe(false);
      expect(shows(id, 10, { kind: 'county', kind_detail: 6 })).toBe(false);
    }
    expect(shows('ws-border-country', 0, { kind: 'country', kind_detail: 2 })).toBe(true);
  });
  test('stack: each dark edge under its line, countries over states', () => {
    expect(layers.map((l) => l.id)).toEqual([BORDERS_BOTTOM, 'ws-border-state', 'ws-border-country-edge', 'ws-border-country']);
  });
  test('the borders switch controls them', () => {
    expect((LAYERS.find((l) => l.id === 'bm-borders') as any).sourceLayers).toContain(BORDER_SOURCE_LAYER);
    for (const l of layers) expect(l['source-layer']).toBe(BORDER_SOURCE_LAYER);
  });
});
