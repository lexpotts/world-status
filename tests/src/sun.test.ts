import { describe, expect, test } from 'vitest';
import { diskPosition, solarB0, SUN_CHANNELS, DEFAULT_SUN_CHANNEL } from '../../src/sun';
import { bodyById } from '../../src/planets';

describe('solar geometry', () => {
  test('the disk-center latitude B0 swings ±7.25° through the year', () => {
    expect(solarB0(new Date('2026-09-08T00:00Z'))).toBeCloseTo(7.25, 0);
    expect(solarB0(new Date('2026-03-07T00:00Z'))).toBeCloseTo(-7.25, 0);
    expect(Math.abs(solarB0(new Date('2026-06-06T00:00Z')))).toBeLessThan(0.3);
    expect(Math.abs(solarB0(new Date('2026-12-08T00:00Z')))).toBeLessThan(0.3);
  });
  test('Stonyhurst longitude 0 faces Earth; west is on the right; the far side is hidden', () => {
    expect(diskPosition(0, 0, 0)).toEqual([0, 0]);
    const w = diskPosition(90, 0, 0)!;
    expect(w[0]).toBeCloseTo(1); expect(w[1]).toBeCloseTo(0);
    expect(diskPosition(-60, 30, 0)![0]).toBeLessThan(0);
    expect(diskPosition(120, 0, 0)).toBeNull();
    // With B0 = +7°, the north pole tips toward us and sits just inside the top limb.
    const n = diskPosition(0, 90, 7)!;
    expect(n[1]).toBeCloseTo(Math.cos((7 * Math.PI) / 180));
    expect(diskPosition(0, -90, 7)).toBeNull();
  });
  test('the Sun is a world with every channel and a sensible default', () => {
    const sun = bodyById('sun')!;
    expect(sun.sun).toBe(true);
    expect(sun.layers.map((l) => +l.id)).toEqual(SUN_CHANNELS.map((c) => c.source));
    expect(sun.layers.some((l) => +l.id === DEFAULT_SUN_CHANNEL)).toBe(true);
    for (const c of SUN_CHANNELS) expect(c.note.length).toBeGreaterThan(20);
  });
});

describe('the image sheet (off-limb corona)', async () => {
  const { planePoint, sunPlaneMesh, GLOBE_RADIUS_M } = await import('../../src/sun');
  const RAD = Math.PI / 180;
  /** lon/lat/alt back to Stonyhurst cartesian in solar radii (X toward Earth at B0 = 0). */
  const xyz = ([lon, lat, alt]: number[]) => {
    const r = 1 + alt / GLOBE_RADIUS_M;
    return [r * Math.cos(lat * RAD) * Math.cos(lon * RAD), r * Math.cos(lat * RAD) * Math.sin(lon * RAD), r * Math.sin(lat * RAD)];
  };
  test('limb points sit on the surface, the center at the core', () => {
    expect(planePoint(1, 0, 0).map((v) => Math.round(v))).toEqual([90, 0, 0]);
    expect(planePoint(-1, 0, 0).map((v) => Math.round(v))).toEqual([-90, 0, 0]);
    expect(planePoint(0, 1, 0)[1]).toBeCloseTo(90);
    expect(planePoint(0, 0, 3)[2]).toBeCloseTo(-GLOBE_RADIUS_M, -1); // within 10 m (guard against 0/0)
    expect(planePoint(1.5, 0, 0)[2]).toBeCloseTo(0.5 * GLOBE_RADIUS_M);
  });
  test('every vertex lies on the plane facing Earth and maps back to its place on the image', () => {
    const b0 = 5, b = b0 * RAD;
    const V = [Math.cos(b), 0, Math.sin(b)], W = [0, 1, 0], N = [-Math.sin(b), 0, Math.cos(b)];
    const dot = (a: number[], c: number[]) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
    const size = 1536, radius = 480, m = sunPlaneMesh(b0, size, radius, 8);
    for (let k = 0; k < m.positions.length / 3; k++) {
      const p = xyz(Array.from(m.positions.slice(k * 3, k * 3 + 3)));
      const [u, v] = m.texCoords.slice(k * 2, k * 2 + 2);
      expect(Math.abs(dot(p, V))).toBeLessThan(1e-6);
      expect(dot(p, W)).toBeCloseTo((u * size - size / 2) / radius, 6);
      expect(dot(p, N)).toBeCloseTo((size / 2 - v * size) / radius, 6);
    }
    expect(m.vertexCount).toBe(8 * 8 * 6);
  });
  test('only channels with something above the limb get a sheet', async () => {
    const { SUN_CHANNELS } = await import('../../src/sun');
    const off = new Set(SUN_CHANNELS.filter((c) => c.offLimb).map((c) => c.source));
    for (const s of [18, 19, 15, 16]) expect(off.has(s), String(s)).toBe(false); // HMI, AIA UV: nothing off-disk
    for (const s of [10, 13, 94, 10001]) expect(off.has(s), String(s)).toBe(true);
  });
});
