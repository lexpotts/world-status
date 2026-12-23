// Jupiter: the field model reproduces published numbers, the baked data is oriented like the maps,
// and the map closest in time is the one shown.
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { angleBetween } from '../../src/context';
import { measurePixels } from '../../src/giants';
import { CLOUD_MAPS, deepHeat, fmtNum, JUPITER, probeAt, probeChart, upperTemp } from '../../src/jupiter';
import { PROBE } from '../../src/jupiter.gen';
import { bodyById, shownLayer } from '../../src/planets';
import { sitesAt } from '../../shared/missions.mjs';
import { timeline } from '../../src/missions';

const { measures: MEASURES } = JUPITER, { strength: fieldStrength, lines: jupiterLines, poles: MAGNETIC_POLES, surfaceRadius } = JUPITER.magnet;
const jup = bodyById('jupiter')!;

describe('magnetic field', () => {
  test('matches JRM33: strongest ~21.8 gauss near 41°N 145°W, a tenth of that at the weakest', () => {
    let hi = [0, 0, 0], lo = 99;
    for (let lat = -88; lat <= 88; lat += 4) for (let lon = -180; lon < 180; lon += 5) {
      const v = fieldStrength(lon, lat);
      if (v > hi[0]) hi = [v, lon, lat];
      lo = Math.min(lo, v);
    }
    expect(hi[0]).toBeGreaterThan(21); expect(hi[0]).toBeLessThan(22.1);
    expect(angleBetween([hi[1], hi[2]], [-145, 41]) * 57.3).toBeLessThan(6);
    expect(lo).toBeGreaterThan(1.6); expect(lo).toBeLessThan(2.2);
  });
  test('the axis tilts about 10° toward 196°W (System III)', () => {
    expect(90 - MAGNETIC_POLES.north[1]).toBeCloseTo(10.25, 0);
    expect(Math.abs(MAGNETIC_POLES.north[0] - 163.6)).toBeLessThan(3);
  });
  test('lines start and end on the flattened planet and reach their shell', () => {
    expect(surfaceRadius(90)).toBeCloseTo(66854 / 71492, 6);
    for (const l of jupiterLines()) {
      expect(l.path[0][2]).toBeLessThan(1000); expect(l.path.at(-1)![2]).toBeLessThan(1000);
      expect(l.path[0][1] * l.path.at(-1)![1], `shell ${l.shell}`).toBeLessThan(0); // one foot in each hemisphere
      const top = Math.max(...l.path.map((p) => p[2])) / 6371200 + 1;
      expect(top).toBeGreaterThan(l.shell * 0.95); expect(top).toBeLessThan(l.shell * 1.25);
    }
  });
});

describe('measured maps', () => {
  test('deep heat covers 60°S to 60°N only', () => {
    expect(deepHeat(0)).toBeGreaterThan(790); expect(deepHeat(59.5)).not.toBeNull();
    expect(deepHeat(61)).toBeNull(); expect(deepHeat(-61)).toBeNull();
  });
  test('upper atmosphere: the published hot arc is where the paper puts it', () => {
    // From the dataset's lon_lat_pairs.txt (longitudes west). Mirrored or shifted, the arc would miss.
    const arc: [number, number][] = [[285.794, 63.11], [265.738, 62.99], [245.682, 60.66], [225.627, 57.87], [205.571, 51.57], [185.515, 47.82], [165.46, 45.55]];
    const at = arc.map(([w, lat]) => upperTemp(-w, lat));
    expect(at.every((v) => v != null)).toBe(true);
    expect(at.reduce((a, b) => a! + b!, 0)! / at.length).toBeGreaterThan(820);
  });
  test('gaps stay clear, and every measured value fits its color scale', () => {
    for (const m of MEASURES) {
      const px = measurePixels(m), clear = px.filter((_, i) => i % 4 === 3).filter((a) => a === 0).length / (px.length / 4);
      if (m.id === 'field') expect(clear).toBe(0);
      if (m.id === 'heat') expect(clear).toBeCloseTo(1 / 3, 2);
      if (m.id === 'upper') expect(clear).toBeCloseTo(0.671, 2);
      for (let lat = -89; lat < 90; lat += 4) for (let lon = -179; lon < 180; lon += 6) {
        const v = m.value(lon, lat);
        if (v != null) { expect(v).toBeGreaterThanOrEqual(m.domain[0]); expect(v).toBeLessThanOrEqual(m.domain[1]); }
      }
    }
  });
});

describe('cloud maps', () => {
  test('each has its file, and the Great Red Spot at its latitude', () => {
    for (const m of CLOUD_MAPS) {
      expect(fs.existsSync(new URL(`../../public/jupiter/${m.id}.jpg`, import.meta.url)), m.id).toBe(true);
      expect(Math.abs(m.grs[1] + 20), m.id).toBeLessThan(1.2);
    }
  });
  test('"auto" picks the map closest in time; a chosen map stays', () => {
    const on = (iso: string, id = 'auto') => shownLayer(jup, id, Date.parse(iso)).id;
    expect(on('1979-03-05')).toBe('cassini');
    expect(on('2016-08-27')).toBe('opal-2016a');
    expect(on('2030-01-01')).toBe(CLOUD_MAPS.at(-1)!.id);
    expect(on('2030-01-01', 'cassini')).toBe('cassini');
  });
});

describe('Galileo probe', () => {
  test('readings run from 1,029 km up to 22 bar, top to bottom', () => {
    expect(PROBE[0][0]).toBeCloseTo(1028.6); expect(PROBE.at(-1)![1]).toBeCloseTo(22.1);
    for (let i = 1; i < PROBE.length; i++) { expect(PROBE[i][0]).toBeLessThan(PROBE[i - 1][0]); expect(PROBE[i][1]).toBeGreaterThanOrEqual(PROBE[i - 1][1] * 0.98); }
    expect(probeAt(0)[1]).toBeGreaterThan(0.9); expect(probeAt(0)[1]).toBeLessThan(1.1); // height 0 is the 1-bar level
    expect(fmtNum(2.58e-11)).toBe('2.6×10⁻¹¹');
    expect(probeChart()).not.toMatch(/NaN|undefined/);
  });
  test('appears where it went in, once it had', () => {
    const probe = (iso: string) => sitesAt('jupiter', Date.parse(iso)).find((s) => s.mission.id === 'galileoprobe');
    expect(probe('1995-12-07T21:00Z')).toBeUndefined();
    expect(probe('1995-12-07T23:00Z')?.site.kind).toBe('entry');
    expect(timeline('jupiter').find((r) => r.mission.id === 'galileoprobe')!.segments.map((s) => s.kind)).toEqual(['descent']);
  });
});
