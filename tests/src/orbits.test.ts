// Moons, sunlight and temperatures of the giant planets.
import { describe, expect, test } from 'vitest';
import type { TrackRow } from '../../src/context';
import { coldest, depthAt, depthChart } from '../../src/depths';
import { JUPITER } from '../../src/jupiter';
import { MARS } from '../../src/mars';
import { MERCURY } from '../../src/mercury';
import { MOON } from '../../src/moon';
import { VENUS } from '../../src/venus';
import { darkness, moonsAt, orbitCircle, sunlight, sunNote } from '../../src/orbits';
import { glowAt, NEPTUNE, SATURN, URANUS } from '../../src/outer';
import { DEPTHS, GLOW } from '../../src/outer.gen';

const H = 3600_000, RAD = Math.PI / 180;
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
const apart = (a: [number, number], b: [number, number]) => Math.acos(Math.min(1, Math.sin(a[1] * RAD) * Math.sin(b[1] * RAD) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((a[0] - b[0]) * RAD))) / RAD;
/** A moon on a round orbit tilted by `incl`, over a planet spinning `spin` degrees an hour, as the relay would give it. */
function fake(incl: number, period: number, spin: number, sunLat = 10) {
  const where = (h: number): [number, number] => {
    const a = (h / period) * 360 * RAD, x = Math.cos(a), y = Math.sin(a) * Math.cos(incl * RAD), z = Math.sin(a) * Math.sin(incl * RAD);
    return [lon180(Math.atan2(y, x) / RAD - spin * h), Math.asin(z) / RAD];
  };
  const track: TrackRow[] = [], sun: TrackRow[] = [];
  for (let h = 0; h <= 6; h += 0.25) {
    const [lon, lat] = where(h);
    track.push([h * H, +lon.toFixed(3), +lat.toFixed(3), 400_000]);
    sun.push([h * H, +lon180(50 - spin * h).toFixed(3), sunLat, 0]);
  }
  return { track, sun, where };
}

describe('moons', () => {
  test.each([['a quick moon', 1, 22.6, 33.8], ['a slow, tilted one', 15, 1900, 33.8], ['one going backward', 157, 141, 22.5], ['a planet spinning backward', 4, 34, -20.9]])('%s: the orbit goes through where it is and where it will be', (_n, incl, period, spin) => {
    const { track, sun, where } = fake(incl, period, spin), t = 3;
    const path = orbitCircle(track, sun, t * H);
    expect(apart(path[0], where(t))).toBeLessThan(0.1);
    // A quarter turn later; the planet's turning in between is taken out.
    const later = where(t + period / 4), seen: [number, number] = [lon180(later[0] + (spin * period) / 4), later[1]];
    expect(Math.min(...path.map((p) => apart(p, seen)))).toBeLessThan(1.1);
    expect(path.flat().every(Number.isFinite)).toBe(true);
  });
  test('positions follow the clock', () => {
    const { track, sun, where } = fake(5, 40, 30);
    const [m] = moonsAt({ body: 'saturn', sun, moons: [{ name: 'X', note: '', track }] }, 2.1 * H);
    expect(apart([m.lon, m.lat], where(2.1))).toBeLessThan(0.05); expect(m.km).toBe(400_000);
  });
});

describe('sunlight', () => {
  const sun = (lat: number): TrackRow[] => [[0, 30, lat, 0], [H, 30, lat, 0]];
  test('night is opposite the sun, and the poles follow the season', () => {
    const s = sunlight(sun(20), 0, 1)!;
    expect(s.night).toEqual([-150, expect.closeTo(-20, 6)]); expect(s.overhead).toBeCloseTo(20); expect(s.polar).toBeCloseTo(70);
    expect(darkness(s.night, 30, 20)).toBe(0); expect(darkness(s.night, -150, -20)).toBe(1); expect(darkness(s.night, 120, 0)).toBeCloseTo(0.5, 1);
    expect(sunNote(s)).toBe('The sun is overhead at 20°N. North of 70°N it doesn’t set during a day here; south of 70°S it doesn’t rise.');
    expect(sunNote(sunlight(sun(-20), 0, 1)!)).toBe('The sun is overhead at 20°S. South of 70°S it doesn’t set during a day here; north of 70°N it doesn’t rise.');
  });
  test('on flattened Saturn the ground’s slope decides: checked against the ellipsoid itself', () => {
    const flat = SATURN.flat, dec = 26.7, s = sunlight(sun(dec), 0, flat)!;
    for (let lat = -85; lat <= 85; lat += 10) for (let lon = -180; lon < 180; lon += 30) {
      const p = [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD) / flat ** 2]; // the upward direction
      const up = p[0] * Math.cos(dec * RAD) * Math.cos(30 * RAD) + p[1] * Math.cos(dec * RAD) * Math.sin(30 * RAD) + p[2] * Math.sin(dec * RAD);
      if (Math.abs(up) > 0.06) expect(darkness(s.night, lon, lat), `${lat} ${lon}`).toBe(up > 0 ? 0 : 1);
    }
  });
  test('a sun over the equator leaves no polar night', () => {
    const s = sunlight(sun(0.03), 0, 0.9)!;
    expect(s.polar).toBeGreaterThan(89.9); expect(sunNote(s)).toBe('The sun is over the equator: it rises and sets almost everywhere now.');
  });
});

describe('temperatures', () => {
  test('by latitude: the patterns published from the same instrument', () => {
    // Uranus (Orton et al. 2015): cooler at 30–40° on both sides than at the equator and poles.
    const u = (l: number) => glowAt('uranus', l)!;
    for (const s of [-1, 1]) { expect(u(35 * s)).toBeLessThan(u(-5) - 2); expect(u(35 * s)).toBeLessThan(u(85 * s) - 1.5); }
    // Neptune (Conrath et al. 1998): cold southern mid-latitudes, warm equator and pole.
    const n = (l: number) => glowAt('neptune', l)!;
    expect(n(-45)).toBeLessThan(n(0) - 4); expect(n(-45)).toBeLessThan(n(-75) - 3);
    expect(glowAt('saturn', 60)!).toBeLessThan(glowAt('saturn', -30)! - 4);
  });
  test('gaps stay blank, and values blend inside the bands', () => {
    expect(glowAt('neptune', 60)).toBeNull(); expect(glowAt('uranus', 5)).toBeNull(); expect(glowAt('saturn', -57)).toBeNull(); expect(glowAt('saturn', 85)).toBeNull();
    expect(glowAt('neptune', -40)).toBeCloseTo((53.9 + 54.4) / 2, 5); expect(glowAt('neptune', -80)).toBe(58.2);
    for (const p of ['saturn', 'uranus', 'neptune'] as const) for (const [lat, k, err] of GLOW[p]) { expect(glowAt(p, lat)).toBe(k); expect(err).toBeLessThan(0.6); }
  });
  test('by depth: published values, and the two kinds of measurement agree', () => {
    expect(depthAt('saturn', 1000)).toEqual([1000, 134.8]); expect(depthAt('uranus', 1000)).toEqual([1000, 76.4]); expect(depthAt('neptune', 1000)).toEqual([1000, 71.5]);
    // The infrared band reads the air near 0.1 to 0.2 bar. Compare it, in the band nearest to where the radio signal passed.
    for (const [p, lat] of [['saturn', 36], ['uranus', -5], ['neptune', 35]] as const) {
      expect(Math.abs(glowAt(p, lat)! - depthAt(p, 150)[1]), p).toBeLessThan(3);
      expect(coldest(p)[0]).toBeGreaterThan(50); expect(coldest(p)[0]).toBeLessThan(200);
      expect(DEPTHS[p].length).toBeGreaterThan(60);
      expect(depthChart(p)).not.toMatch(/NaN|undefined/);
    }
  });
  test('every planet’s fold-outs have their own names', () => {
    for (const g of [MERCURY, MOON, VENUS, MARS, JUPITER, SATURN, URANUS, NEPTUNE]) { expect(new Set(g.charts.map((c) => c.id)).size).toBe(g.charts.length); for (const c of g.charts) expect(c.html()).toMatch(/chart-svg|<img|isn’t available/); }
  });
});
