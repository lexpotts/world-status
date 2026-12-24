// Jupiter: the field model reproduces published numbers, the baked data is oriented like the maps,
// and the map closest in time is the one shown.
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { angleBetween } from '../../src/context';
import { measurePixels } from '../../src/giants';
import { bubbleChart, bubbleSize, edgeAt, JUPITER_EXTRAS, mainRings, MOON_COLORS, passAt, shockAt, spotAt } from '../../src/jupiter-extras';
import { CYCLONES, SHOCK_DOTS, SPOTS, WIND } from '../../src/jupiter-extras.gen';
import { footprints, makeField } from '../../src/giants';
import { glowIn, windIn } from '../../src/outer';
import { JRM33_ROWS } from '../../src/jupiter.gen';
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

describe('auroras, cyclones and the bubble', () => {
  const T = (d: string) => Date.parse(d), extra = (id: string) => JUPITER_EXTRAS.find((x) => x.id === id)!;
  test('the spots Io lights follow the magnetic field: within 1° or so of lines traced from its orbit', () => {
    const [a, b] = footprints(makeField(JRM33_ROWS, 2021), 5.9, 144), [n, s] = a[0][1] > 0 ? [a, b] : [b, a];
    for (const [ring, h] of [[n, 'N'], [s, 'S']] as const) {
      const off = SPOTS.Io[h].map(([, lon, lat]) => Math.min(...ring.map((p) => angleBetween(p, [lon, lat]) * 57.3))).sort((x, y) => x - y);
      expect(off[off.length >> 1], h).toBeLessThan(1); expect(off[off.length - 1], h).toBeLessThan(4);
    }
  });
  test('spots are placed from where the moon is, and left out where never seen', () => {
    const [m, lon, lat] = SPOTS.Io.S[10], [, , next] = SPOTS.Io.S[11];
    expect(spotAt('Io', 'S', m)![0]).toBeCloseTo(lon, 6); expect(spotAt('Io', 'S', m)![1]).toBe(lat);
    expect(spotAt('Io', 'S', m + 2.5)![1]).toBeCloseTo((lat + next) / 2, 5);
    expect(Array.from({ length: 72 }, (_, i) => spotAt('Io', 'N', i * 5 - 178)).filter((x) => !x).length).toBeGreaterThan(15);
    const d = extra('spots').draw(0, null, [{ name: 'Io', lon: m }, { name: 'Callisto', lon: 0 }]);
    expect(d.dots!.some((x) => x.color === MOON_COLORS.Io && x.lat === lat)).toBe(true); expect(extra('spots').draw(0, null).dots).toEqual([]);
    for (const g of d.ground!) for (let i = 1; i < g.path.length; i++) expect(Math.abs(g.path[i][0] - g.path[i - 1][0])).toBeLessThan(181);
  });
  test('the main auroras ring both poles, poleward of Io’s track', () => {
    const lats = mainRings().map((r) => r.map((p) => Math.abs(p[1])));
    for (const l of lats) { expect(Math.min(...l)).toBeGreaterThan(50); expect(Math.max(...l)).toBeLessThan(89); }
  });
  test('eight cyclones around the north pole, five around the south, drifting west', () => {
    expect(passAt('north', 0)[1]).toHaveLength(9); expect(passAt('south', 0)[1]).toHaveLength(6);
    for (const [pole, n, lo, hi] of [['north', 8, 81, 86], ['south', 5, 82, 87]] as const) for (const [, list] of CYCLONES[pole]) for (const [i, lon, lat] of list) {
      expect(i).toBeLessThanOrEqual(n); expect(Math.abs(lon)).toBeLessThanOrEqual(180); expect(Math.sign(lat)).toBe(pole === 'north' ? 1 : -1);
      if (i) { expect(Math.abs(lat)).toBeGreaterThan(lo); expect(Math.abs(lat)).toBeLessThan(hi); } else expect(Math.abs(lat)).toBeGreaterThan(86);
    }
    const one = (t: string) => passAt('south', T(t))[1].find(([i]) => i === 1)![1];
    const west = (((one('2017-02-02') - one('2022-01-12')) % 360) + 360) % 360; expect(west).toBeGreaterThan(30); expect(west).toBeLessThan(60);
    expect(passAt('south', T('2026-12-24'))[0]).toBe('2022-01-12'); expect(extra('cyclones').note(T('2026-12-24'))).toContain('ends in January 2022');
  });
  test('the bubble: usual size between the two published ones, measured on days it was crossed', () => {
    expect(bubbleSize(T('1990-01-01')).on).toBeNull(); expect(bubbleSize(T('1990-01-01')).edge).toBeGreaterThan(60); expect(bubbleSize(T('1990-01-01')).edge).toBeLessThan(92);
    const p10 = bubbleSize(T('1973-12-01T12:00Z')); expect(p10.on).not.toBeNull(); expect(p10.edge).toBeLessThan(60); // squeezed from 96 to 50 in days, as Pioneer 10 found
    expect(bubbleSize(T('1973-11-27T20:00Z')).edge).toBeGreaterThan(80);
    expect(edgeAt(60)(0)).toBe(60); expect(shockAt(60)(0)).toBe(60);
    const usual = bubbleSize(0), near = SHOCK_DOTS.filter(([x, r]) => x > 0 && Math.hypot(x, r) > 0).map(([x, r]) => Math.hypot(x, r) / shockAt(usual.shock)(Math.atan2(r, x))).sort((a, b) => a - b);
    expect(near[near.length >> 1]).toBeGreaterThan(0.65); expect(near[near.length >> 1]).toBeLessThan(1.3);
    expect(extra('bubble').draw(0, [10, 2]).space!.length).toBeGreaterThan(20); expect(extra('bubble').draw(0, null)).toEqual({});
    expect(bubbleChart()).not.toMatch(/NaN|undefined/); for (const x of JUPITER_EXTRAS) for (const t of ['1970-01-01', '2018-01-01', '2026-12-24']) expect(x.note(T(t))).not.toMatch(/NaN|undefined/);
  });
});
test('winds: a fast eastward jet near 21°N, westward just south of it; warmth peaks at the dark belts', () => {
  const jet = WIND.reduce((a, b) => (b[1] > a[1] ? b : a)); expect(windIn(WIND, 21)!).toBeGreaterThan(110); expect(Math.abs(jet[0])).toBeLessThan(23);
  expect(windIn(WIND, 0)!).toBeGreaterThan(60); expect(windIn(WIND, -17)!).toBeLessThan(-40); expect(windIn(WIND, 85)).toBeNull();
  const m = JUPITER.measures.find((x) => x.id === 'glow')!; expect(m.value(0, 0)!).toBeGreaterThan(m.value(0, 17.5)! + 2); expect(m.value(0, 70)).toBeNull();
  expect(m.value(0, 0)!).toBeGreaterThan(115); expect(m.value(0, 0)!).toBeLessThan(130); expect(glowIn([[2.5, 1, 0]], 5, 40)).toBeNull();
});
