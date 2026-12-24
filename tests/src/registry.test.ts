// Structural checks over every layer definition. Cheap, and they catch the "added a layer
// but forgot X" class of bug: a group missing from the panel order, a map layer stacked
// in the wrong place, a dated layer ignoring the date, a duplicate id.
import { describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import { LAYERS } from '../../src/layers';
import { GROUP_ORDER, MAP_Z } from '../../src/config';
import { BODIES } from '../../src/planets';
import type { Ctx, RasterDef } from '../../src/types';

const ctx = (time: Date | null = null): Ctx => ({
  date: time ? time.toISOString().slice(0, 10) : '2026-11-28',
  time,
  now: time ?? new Date('2026-11-29T12:00:00Z'),
  selection: null,
  select: () => {},
  layerData: () => undefined,
});

describe('layer registry', () => {
  test('ids are unique', () => {
    const ids = LAYERS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('every group is in the panel order', () => {
    const missing = [...new Set(LAYERS.map((l) => l.group))].filter((g) => !GROUP_ORDER.includes(g));
    expect(missing, 'add these groups to GROUP_ORDER in src/config.ts').toEqual([]);
  });

  test('every map-drawn layer has a stacking slot (MAP_Z)', () => {
    // A group missing here sorts to the bottom: e.g. night shading drawn under the imagery.
    const mapKinds = LAYERS.filter((l) => l.kind === 'raster' || l.kind === 'field' || (l.kind === 'dem' && l.mode === 'relief'));
    const missing = [...new Set(mapKinds.map((l) => l.group))].filter((g) => !MAP_Z.includes(g));
    expect(missing, 'add these groups to MAP_Z in src/config.ts').toEqual([]);
  });

  test('every layer explains itself and credits a source over https', () => {
    for (const l of LAYERS) {
      expect(l.name, l.id).toBeTruthy();
      expect(l.desc.length, l.id).toBeGreaterThan(20);
      expect(l.source.label, l.id).toBeTruthy();
      expect(l.source.url, l.id).toMatch(/^https:\/\//);
    }
  });

  test('data layers drawn in a color scale have a legend (photos and imagery need none)', () => {
    const missing = LAYERS.filter((l) => (l.kind === 'raster' || l.kind === 'field') && l.group !== 'Imagery' && !l.legend).map((l) => l.id);
    expect(missing).toEqual([]);
    // Infrared imagery is a color scale too.
    expect(LAYERS.find((l) => l.id === 'geo-ir')?.legend).toContain('ramp');
  });

  test('layers without full history say what they have', () => {
    for (const l of LAYERS.filter((x) => x.liveOnly || x.historyLimitMs || x.historyStart)) {
      expect(l.history, `${l.id} needs a "history" line for the panel`).toBeTruthy();
    }
  });
});

describe('raster tile URLs', () => {
  const rasters = LAYERS.filter((l): l is RasterDef => l.kind === 'raster');
  vi.stubGlobal('fetch', async (url: string) => {
    // The relay's GFW info endpoint: echo the requested date into the tile template.
    if (String(url).startsWith('/api/gfw')) {
      const d = new URL(String(url), 'http://x').searchParams.get('date') ?? '2026-11-25';
      return new Response(JSON.stringify({ from: d, to: d, tiles: `/api/tiles/gfw/{z}/{x}/{y}.png?from=${d}&to=${d}` }));
    }
    return new Response(JSON.stringify({
      host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: 1795980000, path: '/v2/radar/a' }, { time: 1795980600, path: '/v2/radar/b' }] },
    }));
  });

  test.each(rasters.map((r) => [r.id, r] as const))('%s returns usable templates', async (_id, r) => {
    const urls = await r.tiles(ctx());
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(u).toMatch(/^(https:\/\/|\/api\/)/);
      expect(u).toMatch(/\{z\}|\{bbox-epsg-3857\}/);
      expect(u).not.toMatch(/undefined|NaN/);
    }
    if (r.composite) expect(urls.length).toBeGreaterThan(1);
  });

  test.each(rasters.filter((r) => r.dated).map((r) => [r.id, r] as const))('%s follows the selected date', async (_id, r) => {
    const past = new Date('2021-07-15T06:00:00Z');
    const urls = (await r.tiles(ctx(past))).join(' ');
    // Daily layers use the day; monthly ones the first of the month.
    expect(urls.includes('2021-07-15') || urls.includes('2021-07-01')).toBe(true);
  });

  test('10-minute geostationary layers use "default" live and a snapped timestamp in the past', async () => {
    for (const r of rasters.filter((x) => x.id.startsWith('geo-'))) {
      expect((await r.tiles(ctx())).every((u) => u.includes('/default/default/'))).toBe(true);
      const past = (await r.tiles(ctx(new Date('2026-11-01T13:47:31Z')))).join(' ');
      expect(past).toContain('/2026-11-01T13:40:00Z/');
    }
  });
});

describe('regressions', () => {
  test('no hemisphere-sized polygons are drawn by deck.gl', () => {
    // A polygon covering half the planet is triangulated into a few huge flat triangles that cut
    // through the globe (straight terminator, sunken flickering patches). Use an image field instead.
    for (const f of ['layers.ts', 'earth-extra.ts']) {
      const src = fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\b(SolidPolygonLayer|PolygonLayer)\b/);
    }
  });

  test('the day/night layer is an image field drawn above imagery', () => {
    const dn = LAYERS.find((l) => l.id === 'daynight')!;
    expect(dn.kind).toBe('field');
    expect(MAP_Z.indexOf(dn.group)).toBeGreaterThan(MAP_Z.indexOf('Imagery'));
  });

  test('earth-extra loads on its own (no import cycle with layers.ts)', async () => {
    vi.resetModules();
    await expect(import('../../src/earth-extra')).resolves.toBeTruthy();
  });

  test('every planet has maps and sane landmark coordinates', () => {
    for (const b of BODIES) {
      if (!b.sun && !b.dated) expect(b.map, b.id).toMatch(/^\w+\/\w+_simp_cyl$/); // the Sun comes from Helioviewer, Jupiter from public/
      expect(b.layers.length, b.id).toBeGreaterThan(0);
      for (const f of b.features) {
        expect(Math.abs(f.lat), `${b.id}/${f.name}`).toBeLessThanOrEqual(90);
        expect(Math.abs(f.lon), `${b.id}/${f.name}`).toBeLessThanOrEqual(180);
      }
    }
  });
});

test('refresh times fit a browser timer, which wraps after 24.8 days', () => {
  for (const l of LAYERS) if ('refreshMs' in l && l.refreshMs) { expect(l.refreshMs, l.id).toBeLessThan(2 ** 31); expect(l.refreshMs, l.id).toBeGreaterThanOrEqual(15_000); }
});
