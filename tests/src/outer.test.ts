// Saturn, Uranus and Neptune: fields checked against what Voyager 2 itself read on the way past, maps, winds and rings.
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { missionsFor, presentAt, sitesAt } from '../../shared/missions.mjs';
import { fieldLocal, fromLonLat } from '../../src/geomagnetic';
import { makeField, measurePixels, ringMesh, type Giant } from '../../src/giants';
import { FIELD_ROWS, OUTER_MAPS, URANUS_PROFILE } from '../../src/outer.gen';
import { NEPTUNE, ringBlocks, SATURN, saturnUpper, URANUS, uranusAt, uranusChart, windAt } from '../../src/outer';
import { bodyById, shownLayer } from '../../src/planets';

const GIANTS = [SATURN, URANUS, NEPTUNE];
const range = (g: Giant) => {
  let lo = 99, hi = 0, at = 0;
  for (let lat = -88; lat <= 88; lat += 4) for (let lon = -180; lon < 180; lon += 6) {
    const v = g.magnet.strength(lon, lat);
    lo = Math.min(lo, v); if (v > hi) { hi = v; at = lat; }
  }
  return { lo, hi, at };
};

describe('magnetic fields', () => {
  // Magnetometer: PDS VG2-U-MAG-4-SUMM-U1COORDS and VG2-N-MAG-4-SUMM-NLSCOORDS. Position: JPL Horizons, east longitude,
  // latitude, distance in equatorial radii. Upside down, mirrored or turned, a model misses these by far.
  test.each([
    ['uranus', 165.5, 21.3, 4.195, [-260.7, 142.7, 283.1]],
    ['neptune', 99.75, 77.6, 1.181, [8132, 4575, -1377]],
  ] as const)('%s: the model gives what Voyager 2 measured at its closest', (id, lon, lat, r, b) => {
    const f = fieldLocal(makeField(FIELD_ROWS[id], 1986), fromLonLat(lon, lat, r)), size = Math.hypot(...b);
    expect(Math.hypot(...f) / size).toBeGreaterThan(0.93); expect(Math.hypot(...f) / size).toBeLessThan(1.07);
    expect(Math.abs(f[0] - b[0]) / size).toBeLessThan(0.1); // outward part, the same whichever way is up
  });
  test('strengths at the clouds are in the published range', () => {
    const s = range(SATURN), u = range(URANUS);
    expect(s.lo).toBeGreaterThan(0.17); expect(s.hi).toBeLessThan(0.85); expect(s.at).toBe(88);
    expect(u.lo).toBeLessThan(0.15); expect(u.hi).toBeGreaterThan(1); expect(u.hi).toBeLessThan(1.3); // about 0.1 to 1.1 for a plain bar magnet (Ness et al. 1986); Q3 adds detail
    expect(u.at).toBeGreaterThan(0); // strongest in the hemisphere that was dark in 1986: IAU north
  });
  test('tilts: none on Saturn, 59° on Uranus, 47° on Neptune', () => {
    const tilt = (g: Giant) => 90 - g.magnet.poles.north[1];
    expect(tilt(SATURN)).toBeLessThan(0.01); expect(tilt(URANUS)).toBeCloseTo(58.6, 0); expect(tilt(NEPTUNE)).toBeCloseTo(46.9, 0);
  });
  test('lines are finite and start at the clouds', () => {
    for (const g of GIANTS) {
      expect(g.magnet.lines().length).toBe(60);
      for (const l of g.magnet.lines()) {
        expect(l.path.flat().every(Number.isFinite), g.id).toBe(true);
        expect(l.path[0][2], `${g.id} ${l.shell}`).toBeLessThan(1000);
      }
    }
  });
});

describe('measured maps', () => {
  test('every value fits its color scale, and gaps stay clear', () => {
    for (const g of GIANTS) for (const m of g.measures) {
      for (let lat = -89; lat < 90; lat += 3) for (let lon = -179; lon < 180; lon += 7) {
        const v = m.value(lon, lat);
        if (v != null) { expect(v, `${g.id} ${m.id}`).toBeGreaterThanOrEqual(m.domain[0]); expect(v, `${g.id} ${m.id}`).toBeLessThanOrEqual(m.domain[1]); }
      }
      const px = measurePixels(m), clear = px.filter((a, i) => i % 4 === 3 && a === 0).length;
      if (m.id === 'field') expect(clear).toBe(0); else expect(clear, `${g.id} ${m.id}`).toBeGreaterThan(0);
    }
  });
  test('winds: eastward jet on Saturn, backward at the equator of Uranus and Neptune', () => {
    expect(windAt('saturn', 0)).toBeGreaterThan(350);
    expect(windAt('uranus', 0)).toBeLessThan(-30); expect(windAt('uranus', 0)).toBeGreaterThan(-70);
    expect(windAt('uranus', 60)).toBeGreaterThan(200);
    expect(windAt('neptune', 0)).toBe(-398);
    expect(windAt('uranus', -60)).toBeNull(); expect(windAt('neptune', 80)).toBeNull(); expect(windAt('saturn', 85)).toBeNull();
  });
  test('Saturn’s dots: the values the paper’s text quotes, nothing in between', () => {
    expect(saturnUpper(121.6, 61.4)).toBe(523); expect(saturnUpper(63.1, 66.4)).toBe(586); // "586 K" in the north
    expect(saturnUpper(-142.3, -60.7)).toBe(513); expect(saturnUpper(157.6, -85.6)).toBe(373); // "513 K to 373 K between 61° S and 86° S"
    expect(saturnUpper(0, -40)).toBeNull();
  });
  test('Uranus chart', () => {
    expect(uranusAt(3600)[1]).toBe(Math.max(...URANUS_PROFILE.map((r) => r[1])));
    for (const r of URANUS_PROFILE) { expect(r[2]).toBeLessThanOrEqual(r[1]); expect(r[3]).toBeGreaterThanOrEqual(r[1]); }
    expect(uranusChart()).not.toMatch(/NaN|undefined/);
  });
});

describe('rings', () => {
  test('Saturn: B is solid, the Cassini Division and Encke gap are not, nothing outside A but F', () => {
    const mean = (a: number, b: number) => { let s = 0, n = 0; for (let r = a; r <= b; r += 50) { s += ringBlocks(r); n++; } return s / n; };
    expect(mean(100000, 116000)).toBeGreaterThan(0.75);
    expect(mean(118500, 120000)).toBeLessThan(0.2);
    expect(ringBlocks(133600)).toBeLessThan(0.1);
    expect(mean(125000, 133000)).toBeGreaterThan(0.3);
    expect(mean(137500, 139500)).toBeLessThan(0.05);
    expect(ringBlocks(60000)).toBe(0);
  });
  test('sheets lie on the equator at their true distance', () => {
    const m = ringMesh(1.2, 2.3), alt = [...m.positions].filter((_, i) => i % 3 === 2);
    expect(Math.min(...alt) / 6371200 + 1).toBeCloseTo(1.2); expect(Math.max(...alt) / 6371200 + 1).toBeCloseTo(2.3);
    expect([...m.positions].filter((_, i) => i % 3 === 1).every((v) => v === 0)).toBe(true);
    expect(URANUS.rings!.circles!.length).toBe(10);
    for (const c of [...URANUS.rings!.circles!, ...NEPTUNE.rings!.circles!]) { expect(c.r).toBeGreaterThan(1.6); expect(c.r).toBeLessThan(2.6); }
  });
});

describe('maps and missions', () => {
  test('every dated map has its file, in order', () => {
    for (const [p, list] of Object.entries(OUTER_MAPS)) {
      for (const m of list) expect(fs.existsSync(new URL(`../../public/${p}/${m.id}.jpg`, import.meta.url)), `${p}/${m.id}`).toBe(true);
      expect(list.map((m) => m.date)).toEqual([...list.map((m) => m.date)].sort());
      expect(shownLayer(bodyById(p)!, 'auto', Date.parse('2030-01-01')).id).toBe(list.at(-1)!.id);
    }
  });
  test('who was there', () => {
    const at = (b: string, iso: string) => presentAt(b, Date.parse(iso)).map((x) => x.mission.id);
    expect(missionsFor('saturn').map((x) => x.mission.id)).toEqual(['pioneer11', 'voyager1', 'voyager2', 'cassini']);
    expect(missionsFor('uranus').map((x) => x.mission.id)).toEqual(['voyager2']);
    expect(at('uranus', '1986-01-24T18:00Z')).toEqual(['voyager2']); expect(at('neptune', '1989-08-25T04:00Z')).toEqual(['voyager2']);
    expect(at('neptune', '2020-01-01')).toEqual([]);
    expect(sitesAt('saturn', Date.parse('2018-01-01')).map((s) => s.site.kind)).toEqual(['entry']);
  });
});
