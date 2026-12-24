import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { moonsAt, type MoonData } from '../../src/orbits';
import { crossings, eclipsed, shadowExtra, shadows } from '../../src/shadows';

const J = [71492, 66854 / 71492] as const;
const data = JSON.parse(readFileSync(new URL('./shadow-moons.json', import.meta.url), 'utf8')) as MoonData; // JPL Horizons, 8 Dec 2026, 06–12 UTC
describe('shadows of the moons', () => {
  test('8 December 2026 matches the times Astronomy magazine gave, less the light’s 41 minutes to Earth', () => {
    const c = crossings(data, ...J), seen = (t: number) => (t + 40.95 * 60_000 - Date.parse('2026-12-08T00:00Z')) / 60_000;
    const io = c.find((x) => x.name === 'Io')!, eu = c.find((x) => x.name === 'Europa')!;
    expect(Math.abs(seen(io.from) - (8 * 60 + 29))).toBeLessThan(4); expect(Math.abs(seen(io.to) - (10 * 60 + 45))).toBeLessThan(4); expect(Math.abs(seen(eu.to) - (9 * 60 + 9))).toBeLessThan(4);
  });
  test('straight below a moon that is in line with the sun, and its size', () => {
    const [s] = shadows([{ name: 'Io', lon: 20, lat: 0, km: 421800 }], [20, 0], ...J);
    expect(s.at![0]).toBeCloseTo(20); expect(s.at![1]).toBeCloseTo(0);
    expect(Math.max(...s.edge.map((p) => p[0])) - 20).toBeCloseTo((Math.asin(1821.5 / 71492) * 180) / Math.PI, 1);
  });
  test('no shadow from a moon beside or behind the planet; behind it, the moon is in the dark', () => {
    const at = (lon: number, lat = 0) => ({ name: 'Io', lon, lat, km: 421800 });
    expect(shadows([at(110), at(200)], [20, 0], ...J)).toEqual([]);
    expect(eclipsed(at(200), [20, 0], ...J)).toBe(true); expect(eclipsed(at(20), [20, 0], ...J)).toBe(false); expect(eclipsed(at(110), [20, 0], ...J)).toBe(false); expect(eclipsed(at(200, 15), [20, 0], ...J)).toBe(false);
  });
  test('drawn only when there is one, and nothing before the sun is known', () => {
    const x = shadowExtra('jupiter', 'Jupiter', ...J, ''), t = Date.parse('2026-12-08T09:00Z');
    expect(x.draw(t, null)).toEqual({});
    const sun = data.sun.find((r) => r[0] === t)!, d = x.draw(t, [sun[1], sun[2]], moonsAt(data, t));
    expect(d.dots).toHaveLength(1); expect(d.labels![0].text).toBe('Io’s shadow');
  });
});
