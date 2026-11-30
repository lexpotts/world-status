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
