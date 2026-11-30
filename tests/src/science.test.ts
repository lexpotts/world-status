// Small pieces of math the map depends on: sun position, wind interpolation, tile geometry,
// volcano status over time, flare classes, color ramps, history availability.
import { describe, expect, test } from 'vitest';
import { antisolar, subsolar, sunElevationGrid } from '../../src/layers';
import { Field } from '../../src/wind';
import { mercLat, tileBounds } from '../../src/planets';
import { at, flareClass, volcanoStatus, type Eruption, type Volcano, type VolcanoData } from '../../src/earth-extra';
import { esc, ramp } from '../../src/util';
import { unavailableAt } from '../../src/time';
import { LAYERS } from '../../src/layers';

const DAY = 86400_000;

describe('sun position', () => {
  test('declination at the solstices and equinox', () => {
    expect(subsolar(new Date('2024-06-20T20:51:00Z')).lat).toBeCloseTo(23.44, 0);
    expect(subsolar(new Date('2024-12-21T09:20:00Z')).lat).toBeCloseTo(-23.44, 0);
    expect(Math.abs(subsolar(new Date('2024-03-20T03:06:00Z')).lat)).toBeLessThan(0.5);
  });

  test('the sun is over ~0° longitude around 12:00 UTC (within the equation of time)', () => {
    expect(Math.abs(subsolar(new Date('2024-04-15T12:00:00Z')).lon)).toBeLessThan(5);
  });

  test('antisolar point is opposite the subsolar point', () => {
    const d = new Date('2026-11-29T21:00:00Z');
    const s = subsolar(d), a = antisolar(d);
    expect(a[1]).toBeCloseTo(-s.lat, 6);
    expect((((a[0] - s.lon) % 360) + 360) % 360).toBeCloseTo(180, 6);
  });

  test('sun elevation grid: ~90° under the sun, ~-90° opposite, in range everywhere', () => {
    const d = new Date('2026-11-29T21:00:00Z');
    const g = sunElevationGrid(d);
    const s = subsolar(d);
    const idx = (lat: number, lon: number) => Math.round(90 - lat) * 360 + Math.round(lon + 180) % 360;
    expect(g.values[idx(s.lat, s.lon)]).toBeGreaterThan(88);
    const [alon, alat] = antisolar(d);
    expect(g.values[idx(alat, alon)]).toBeLessThan(-88);
    for (const v of g.values) expect(Math.abs(v)).toBeLessThanOrEqual(90);
  });
});

describe('wind field interpolation', () => {
  // 4 x 3 grid, 0..270°E by 90°, lat 90..-90 by 90°: u = column index, v = row index.
  const grid = { level: 'surface', refTime: 0, validTime: 0, forecastHour: 0, nx: 4, ny: 3, lo1: 0, la1: 90, dx: 90, dy: 90, scale: 1,
    u: [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3], v: [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2] };
  const f = new Field(grid);
  test('exact at grid points and bilinear between them', () => {
    expect(f.at(90, 0)).toEqual([1, 1]);
    expect(f.at(45, 45)).toEqual([0.5, 0.5]);
  });
  test('wraps across the antimeridian / prime meridian', () => {
    expect(f.at(-90, 0)[0]).toBeCloseTo(3); // -90 == 270°E
    expect(f.at(315, 0)[0]).toBeCloseTo(1.5); // between 270 (3) and 360/0 (0)
  });
  test('clamps at the poles instead of reading past the grid', () => {
    expect(f.at(0, 95).every(Number.isFinite)).toBe(true);
    expect(f.at(0, -95).every(Number.isFinite)).toBe(true);
  });
});

describe('planet tile geometry', () => {
  test('zoom 0 covers the whole web-mercator world', () => {
    const b = tileBounds(0, 0, 0);
    expect([b.west, b.east]).toEqual([-180, 180]);
    expect(b.north).toBeCloseTo(85.0511, 3);
    expect(b.south).toBeCloseTo(-85.0511, 3);
  });
  test('neighbouring tiles share edges exactly (no seams)', () => {
    const a = tileBounds(5, 10, 12), b = tileBounds(5, 11, 13);
    expect(a.east).toBe(b.west);
    expect(a.south).toBe(b.north);
  });
  test('mercator midpoint is the equator', () => expect(mercLat(0.5)).toBeCloseTo(0, 10));
});

describe('volcano status at a moment in time', () => {
  const v: Volcano = [1, 'Testmons', 0, 0, 'Shield', 2020, 'Nowhere'];
  const T = Date.UTC(2024, 5, 1);
  const data = (es: Eruption[]): VolcanoData => ({ volcanoes: [v], eruptions: es, byNum: new Map([[1, es]]) });
  test('continuing eruption (no end date) is erupting', () => {
    expect(volcanoStatus(data([[1, T - 100 * DAY, null, 2]]), v, T).s).toBe('erupting');
  });
  test('an eruption that has not started yet does not count', () => {
    expect(volcanoStatus(data([[1, T + DAY, null, 2]]), v, T).s).toBe('holocene');
  });
  test('ended within the past year is "recent"; longer ago is "holocene"', () => {
    expect(volcanoStatus(data([[1, T - 200 * DAY, T - 100 * DAY, 1]]), v, T).s).toBe('recent');
    expect(volcanoStatus(data([[1, T - 900 * DAY, T - 800 * DAY, 1]]), v, T).s).toBe('holocene');
  });
});

describe('helpers', () => {
  test('at() finds the latest row at or before a time, within a max gap', () => {
    const rows: [number, number][] = [[0, 1], [10, 2], [20, 3]];
    expect(at(rows, 15)?.[1]).toBe(2);
    expect(at(rows, 25, 3)).toBeNull();
    expect(at(rows, -1)).toBeNull();
  });
  test('flare classes', () => {
    expect(flareClass(3.2e-6)).toBe('C3.2');
    expect(flareClass(1.5e-4)).toBe('X1.5');
    expect(flareClass(5e-8)).toBe('A5.0');
  });
  test('ramp interpolates and clamps', () => {
    const s: [number, [number, number, number, number]][] = [[0, [0, 0, 0, 0]], [10, [100, 200, 0, 255]]];
    expect(ramp(s, 5)).toEqual([50, 100, 0, 128]);
    expect(ramp(s, -5)).toEqual([0, 0, 0, 0]);
    expect(ramp(s, 50)).toEqual([100, 200, 0, 255]);
  });
  test('esc neutralises HTML from upstream data (tooltips use innerHTML)', () => {
    expect(esc('<img src=x onerror=alert(1)>"')).toBe('&lt;img src=x onerror=alert(1)&gt;&quot;');
  });
});

describe('history availability', () => {
  const byId = (id: string) => LAYERS.find((l) => l.id === id)!;
  const now = Date.UTC(2026, 10, 29);
  test('live is always available', () => {
    for (const l of LAYERS) expect(unavailableAt(l, null, now)).toBeNull();
  });
  test('live-only layers say so in the past', () => {
    const liveOnly = { ...byId('radar'), liveOnly: true, historyLimitMs: undefined };
    expect(unavailableAt(liveOnly, new Date(now - 3600_000), now)).toBe('live only');
  });
  test('client-side limits only where no archive can help (radar: 2 h)', () => {
    expect(unavailableAt(byId('radar'), new Date(now - 3600_000), now)).toBeNull();
    expect(unavailableAt(byId('radar'), new Date(now - 3 * 3600_000), now)).toMatch(/far back/);
  });
  test('archived layers ask the relay instead of giving up client-side', () => {
    // The relay answers from its archive or with a "not recorded" note.
    for (const id of ['aircraft', 'ships', 'aurora', 'spacewx', 'wind-surface', 't2m', 'wind-speed', 'sat-visual']) {
      expect(unavailableAt(byId(id), new Date(now - 40 * DAY), now), id).toBeNull();
    }
  });
  test('full-history layers work decades back', () => {
    expect(unavailableAt(byId('quakes'), new Date('1995-01-17T00:00:00Z'), now)).toBeNull();
  });
});

describe('reference lines', () => {
  test('axial tilt (obliquity) matches published values and shrinks slowly', async () => {
    const { obliquity } = await import('../../src/reference');
    expect(obliquity(new Date('2000-01-01T12:00:00Z'))).toBeCloseTo(23.4393, 3); // J2000
    expect(obliquity(new Date('2026-06-21T00:00:00Z'))).toBeCloseTo(23.4359, 3);
    expect(obliquity(new Date('2100-01-01T00:00:00Z'))).toBeLessThan(obliquity(new Date('2000-01-01T00:00:00Z')));
  });
  test('Context layers exist and base map toggles default on', () => {
    const byId = (id: string) => LAYERS.find((l) => l.id === id);
    for (const id of ['graticule', 'parallels', 'meridians', 'plates', 'subsolar']) expect(byId(id)?.group).toBe('Context');
    for (const id of ['bm-borders', 'bm-labels', 'bm-roads']) expect(byId(id)).toMatchObject({ kind: 'basemap', defaultOn: true });
  });
});

describe('lightning', async () => {
  const { wmsTile, frameParams } = await import('../../src/lightning');
  const base = { date: '2026-11-29', now: new Date(), selection: null, select: () => {}, layerData: () => undefined };
  test('WMS tiles keep the bbox placeholder literal for MapLibre', () => {
    const u = wmsTile('https://x/wms', 'a:b', { time: '2026-01-01T00:00:00Z' });
    expect(u).toContain('&bbox={bbox-epsg-3857}');
    expect(u).toContain('crs=EPSG%3A3857');
    expect(u).toContain('time=2026-01-01T00%3A00%3A00Z');
  });
  test('a past time snaps down to the frame cadence', () => {
    const p = frameParams({ ...base, time: new Date('2026-07-15T14:07:31Z') }, 5 * 60_000);
    expect(p).toEqual({ time: '2026-07-15T14:05:00Z' });
  });
  test('live asks for the latest frame but changes URL each frame so refreshes fetch', () => {
    const a = frameParams({ ...base, time: null }, 5 * 60_000, Date.UTC(2026, 0, 1, 0, 1));
    const b = frameParams({ ...base, time: null }, 5 * 60_000, Date.UTC(2026, 0, 1, 0, 6));
    expect(a.time).toBeUndefined();
    expect(a._).not.toBe(b._);
  });
  test('the EUMETSAT archive starts in May 2025; nowCOAST keeps 4 hours', () => {
    const now = Date.UTC(2026, 10, 29);
    const mtg = LAYERS.find((l) => l.id === 'lightning-mtg')!, us = LAYERS.find((l) => l.id === 'lightning-americas')!;
    expect(unavailableAt(mtg, new Date('2025-07-01T12:00:00Z'), now)).toBeNull();
    expect(unavailableAt(mtg, new Date('2025-01-01T12:00:00Z'), now)).toMatch(/before 2025-05-30/);
    expect(unavailableAt(us, new Date(now - 3 * 3600_000), now)).toBeNull();
    expect(unavailableAt(us, new Date(now - 5 * 3600_000), now)).toMatch(/far back/);
  });
});
