// The GRIB2 decoder is hand-written (complex packing + spatial differencing), so test it
// against a real NOAA GFS file: 1° 10 m wind, run 2026-11-29 12Z, analysis hour.
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { decodeGrib2 } from '../../server/grib2.mjs';

const buf = fs.readFileSync(new URL('../fixtures/gfs-1p00-2026112912-f000-wind10m.grb2', import.meta.url));
const msgs = decodeGrib2(buf);
const [u, v] = [msgs.find((m) => m.parameter === 2), msgs.find((m) => m.parameter === 3)];
const at = (grid, lat, lon) => grid.values[Math.round(90 - lat) * 360 + Math.round(((lon % 360) + 360) % 360)];

describe('decodeGrib2 (GFS 1° wind)', () => {
  test('reads both messages with the grid and reference time', () => {
    expect(msgs).toHaveLength(2);
    for (const m of [u, v]) {
      expect(m.category).toBe(2); // momentum
      expect([m.ni, m.nj, m.la1, m.lo1, m.di, m.dj]).toEqual([360, 181, 90, 0, 1, 1]);
      expect(m.values).toHaveLength(360 * 181);
      expect(new Date(m.refTime).toISOString()).toBe('2026-11-29T12:00:00.000Z');
    }
  });

  test('values are finite and physically plausible for 10 m wind', () => {
    for (const m of [u, v]) {
      let lo = Infinity, hi = -Infinity;
      for (const x of m.values) { expect(Number.isFinite(x)).toBe(true); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      expect(lo).toBeGreaterThan(-60);
      expect(hi).toBeLessThan(60);
      expect(hi - lo).toBeGreaterThan(20); // not a constant field
    }
  });

  test('gets the climatology right: trade winds blow west, Southern Ocean westerlies blow east', () => {
    // If spatial differencing or sign-magnitude handling breaks, these flip or go to noise.
    expect(at(u, 15, -140)).toBeLessThan(-3); // NE trades, central Pacific
    expect(at(u, -50, 90)).toBeGreaterThan(3); // Roaring Forties, Indian Ocean
  });

  test('rejects unsupported grids with a clear error', () => {
    const bad = Buffer.from(buf);
    // Section 3 starts right after sections 0 (16 bytes) and 1 (21 bytes); bytes 12-13 are the template.
    bad.writeUInt16BE(30, 16 + 21 + 12);
    expect(() => decodeGrib2(bad)).toThrow(/lat\/lon/);
  });
});
