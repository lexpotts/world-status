import { describe, expect, test } from 'vitest';
import {
  bowShock, dipEquator, dipoleAxis, dipPole, fieldAt, fieldLocal, fromLonLat, magnetopause, outline, stream, toLonLatAlt, traceLine, widthAt, windAt,
} from '../../src/geomagnetic';

const f = fieldAt(2025);
const km = (a: number[], b: number[]) => { const p = fromLonLat(a[0], a[1]), q = fromLonLat(b[0], b[1]); return 6371 * Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])); };

describe('main field (IGRF-14)', () => {
  // Published IGRF-14 pole positions for 2025 (British Geological Survey / WDC Kyoto).
  test('poles match the published positions', () => {
    const [lon, lat] = toLonLatAlt(dipoleAxis(f));
    expect(km([lon, lat], [-72.8, 80.9])).toBeLessThan(25);
    expect(km(dipPole(f, true), [139.3, 85.8])).toBeLessThan(60);
    expect(km(dipPole(f, false), [135.1, -63.9])).toBeLessThan(60);
  });
  test('the north magnetic pole has moved from Canada toward Siberia', () => {
    expect(km(dipPole(fieldAt(1900), true), [-96.2, 70.5])).toBeLessThan(60);
  });
  test('strength is weakest over the South Atlantic and strong near the poles', () => {
    const at = (lon: number, lat: number) => Math.hypot(...fieldLocal(f, fromLonLat(lon, lat)));
    expect(at(-58, -26)).toBeGreaterThan(21_000);
    expect(at(-58, -26)).toBeLessThan(23_500);
    expect(at(135, -64)).toBeGreaterThan(60_000);
  });
  test('the field has no sources: flux in equals flux out', () => {
    let sum = 0, abs = 0;
    for (let lat = -89; lat < 90; lat += 2) for (let lon = 0; lon < 360; lon += 5) {
      const b = fieldLocal(f, fromLonLat(lon, lat))[0] * Math.cos((lat * Math.PI) / 180);
      sum += b; abs += Math.abs(b);
    }
    expect(Math.abs(sum / abs)).toBeLessThan(1e-3);
  });
  test('lines climb, turn over and land in the other hemisphere', () => {
    const line = traceLine(f, fromLonLat(0, 60));
    const top = Math.max(...line.map((p) => Math.hypot(...p)));
    expect(top).toBeGreaterThan(3);
    expect(top).toBeLessThan(6);
    expect(Math.hypot(...line.at(-1)!)).toBeCloseTo(1, 5);
    expect(line.at(-1)![2]).toBeLessThan(-0.6);
  });
  test('the magnetic equator stays in the tropics', () => {
    for (const [, lat] of dipEquator(f, 30)) expect(Math.abs(lat)).toBeLessThan(16);
  });
});

describe('the bubble', () => {
  const calm = { pressure: 2, bz: 0 }, storm = { pressure: 15, bz: -15 };
  test('typical sizes: nose ~10 Re, shock ~13 Re, both squeezed in a storm', () => {
    expect(magnetopause(calm, 0)).toBeGreaterThan(9.5);
    expect(magnetopause(calm, 0)).toBeLessThan(10.8);
    expect(bowShock(calm, 0)).toBeGreaterThan(12.5);
    expect(bowShock(calm, 0)).toBeLessThan(14.5);
    expect(magnetopause(storm, 0)).toBeLessThan(6.6); // geostationary satellites end up outside
  });
  test('the shock stays outside the bubble, and wind flows between them', () => {
    for (const w of [calm, storm, { pressure: 0.3, bz: 5 }]) {
      const mp = outline((t) => magnetopause(w, t), -25), bs = outline((t) => bowShock(w, t), -25);
      for (let x = 12; x >= -25; x--) expect(widthAt(bs, x)).toBeGreaterThanOrEqual(widthAt(mp, x));
      for (const [x, rho] of stream(mp, bs, 3, 20, -25)) expect(rho).toBeGreaterThanOrEqual(widthAt(mp, x));
    }
  });
  test('wind is used when it arrives, not when it is measured', () => {
    const H = 3600_000, wind: [number, number, number][] = [[0, 400, 5], [H, 800, 10]], mag: [number, number, number][] = [[0, 5, -1], [H, 9, -8]];
    expect(windAt(wind, mag, 0.5 * H)).toBeNull(); // still on its way
    expect(windAt(wind, mag, 1.1 * H)).toMatchObject({ speed: 400, bz: -1 });
    expect(windAt(wind, mag, 1.6 * H)).toMatchObject({ speed: 800, bz: -8 });
    expect(windAt(wind, mag, 9 * H)).toBeNull(); // stale
  });
});
