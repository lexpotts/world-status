// The Moon: sun and Earth overhead against JPL Horizons, phases, maps against known places, dated events, the wake, charts.
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { capMesh, measureLegend, measurePixels } from '../../src/giants';
import { airChart, craters, crust, dayChart, flashes, gravity, groundTemp, iceShare, iron, localHour, magnetic, MOON, moonReady, moonSky, nearSide, phaseText, quakeChart, quakes, readAir, readDay, readQuakes, setMoonMaps, sunTrack, thorium, titanium, wake, windText } from '../../src/moon';
import { AIR, DAY_CURVES, DEEP, FLASHES, NEW_CRATERS, QUAKE_MONTHS, SHALLOW } from '../../src/moon.gen';
import { heightsFor } from './heights';

const T = (s: string) => Date.parse(s), gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180), read = (n: string) => new Uint8Array(fs.readFileSync(`public/moon/${n}.bin`));
const extra = (id: string) => MOON.extras!.find((x) => x.id === id)!, dots = (d: { dots?: unknown[] }) => d.dots!.length;
beforeAll(() => { setMoonMaps({ maps: read('maps'), heat: read('heat') }); heightsFor('moon'); });
afterAll(() => setMoonMaps(null));

describe('sky', () => {
  test.each([['2026-12-24T12:00Z', 0.484, -4.534, 354.164, -1.18, 0.00238417632], ['2009-07-22T02:35Z', 0.672, -0.092, 180.661, 0.021, 0.00238994431], ['1969-07-20T20:17Z', 352.841, 1.698, 102.787, 1.299, 0.00260368911]])('Earth and sun overhead where JPL Horizons has them, %s', (d, eLon, eLat, sLon, sLat, au) => {
    const s = moonSky(T(d));
    expect(gap(s.earth[0], eLon)).toBeLessThan(0.1); expect(Math.abs(s.earth[1] - eLat)).toBeLessThan(0.1);
    expect(gap(s.sun[0], sLon)).toBeLessThan(0.1); expect(Math.abs(s.sun[1] - sLat)).toBeLessThan(0.1);
    expect(Math.abs(s.earthKm - au * 149597870.7)).toBeLessThan(700);
  });
  test('phases', () => {
    expect(phaseText(T('2026-12-24T01:30Z'))).toContain('Full Moon, 100% lit'); expect(phaseText(T('2009-07-22T02:35Z'))).toContain('New Moon, 0% lit'); expect(phaseText(T('1969-07-20T20:17Z'))).toMatch(/Waxing crescent, 3\d% lit/);
    expect(windText(T('2026-12-24T01:30Z'))).toContain('inside the tail'); expect(windText(T('2009-07-22T02:35Z'))).toContain('out in the solar wind');
  });
  test('Apollo 11 landed in the morning; the sun moves west half a degree an hour', () => {
    const noon = moonSky(T('1969-07-20T20:17Z')).sun[0]; expect(localHour(23.47, noon)).toBeGreaterThan(6); expect(localHour(23.47, noon)).toBeLessThan(7.5);
    const k = sunTrack(T('2026-01-01')); expect(gap(k[0][1], k[6][1])).toBeCloseTo(3.05, 1); expect(((k[6][1] - k[0][1] + 540) % 360) - 180).toBeLessThan(0);
  });
  test('the near side: its edge is 90° from where Earth is overhead', () => {
    const d = nearSide(T('2026-12-24')), [lon0, lat0] = moonSky(T('2026-12-24')).earth, e = { lon: lon0, lat: lat0 }, R = Math.PI / 180;
    for (const [lon, lat] of d.ground!.flatMap((g) => g.path)) expect(Math.acos(Math.sin(lat * R) * Math.sin(e.lat * R) + Math.cos(lat * R) * Math.cos(e.lat * R) * Math.cos((lon - e.lon) * R)) / R).toBeGreaterThan(88);
    expect(e.lon ** 2 + e.lat ** 2).toBeLessThan(11 ** 2);
  });
});

describe('maps', () => {
  test('temperature: about 115 °C at noon, below −170 °C before dawn, cold at the poles', () => {
    expect(groundTemp(0, 0, 0)!).toBeGreaterThan(105); expect(groundTemp(0, 0, 0)!).toBeLessThan(127); expect(groundTemp(0, 0, 100)!).toBeLessThan(-165); expect(groundTemp(0, 0, -178)!).toBeLessThan(-160);
    expect(groundTemp(0, 88, 0)!).toBeLessThan(-60); expect(groundTemp(50, 0, 0)!).toBeLessThan(groundTemp(0, 0, 0)!);
  });
  test('crust thinner on the near side; mascons; lava seas rich in iron, titanium and thorium', () => {
    let near = 0, far = 0, a = 0; for (let y = -89.5; y < 90; y++) for (let x = -89.5; x < 90; x++) { const w = Math.cos(y * Math.PI / 180); near += crust(x, y)! * w; far += crust(x + 180, y)! * w; a += w; }
    expect(near / a).toBeLessThan(far / a - 5); expect((near + far) / 2 / a).toBeCloseTo(38.5, 0);
    expect(gravity(-18, 33)!).toBeGreaterThan(150); expect(gravity(18, 27)!).toBeGreaterThan(150);
    expect(iron(-45, 15)!).toBeGreaterThan(15); expect(iron(180, 10)!).toBeLessThan(8); expect(titanium(23.5, 0.7)!).toBeGreaterThan(titanium(180, 10)! + 3); expect(thorium(-18, 40)! + thorium(-18, -5)!).toBeGreaterThan(6); expect(thorium(180, 10)!).toBeLessThan(2);
  });
  test('magnetic patches: strong at Reiner Gamma, weak in most places', () => { expect(magnetic(-59, 7.4)!).toBeGreaterThan(80); expect(magnetic(-20, 35)!).toBeLessThan(20); });
  test('ice: only near the poles, and more likely the closer to them', () => {
    expect(iceShare(0, 0)).toBeNull(); expect(iceShare(0, 70)).toBeNull(); expect(iceShare(40, -60)).toBeNull();
    const mean = (lat: number) => { let s = 0; for (let x = -179; x < 180; x += 2) s += iceShare(x, lat) ?? 0; return s / 180; };
    for (const s of [1, -1]) expect(mean(89 * s)).toBeGreaterThan(mean(81 * s) + 20);
  });
  test('all paint, with legends', () => {
    for (const m of MOON.measures) {
      const px = measurePixels(m, m.frame?.(T('2020-01-01'))); let on = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) on++;
      if (m.id === 'ice') { expect((on / px.length) * 4).toBeGreaterThan(0.11); expect((on / px.length) * 4).toBeLessThan(0.14); } else expect((on / px.length) * 4, m.id).toBeGreaterThan(0.999);
      expect(measureLegend(m, 0) + m.note + m.when).not.toMatch(/undefined|NaN/);
    }
  });
});

describe('events', () => {
  test('appear once they have happened', () => {
    expect(dots(flashes(T('2005-01-01')))).toBe(0); expect(dots(flashes(T('2021-01-01')))).toBe(FLASHES.length); expect(FLASHES.length).toBeGreaterThan(400);
    expect(dots(craters(T('2009-01-01')))).toBe(0); expect(dots(craters(T('2026-01-01')))).toBe(NEW_CRATERS.length); expect(NEW_CRATERS.length).toBe(21);
    expect(dots(quakes(T('1970-01-01')))).toBe(DEEP.length); expect(dots(quakes(T('1980-01-01')))).toBe(DEEP.length + SHALLOW.length);
    for (const f of FLASHES) expect(gap(f[2] as number, 0)).toBeLessThan(95); // filmed from Earth
    for (const d of [flashes(T('2026-01-01')), craters(T('2026-01-01')), quakes(T('2026-01-01'))]) expect(JSON.stringify(d)).not.toMatch(/NaN|undefined|null|Invalid/);
  });
  test('the wake runs away from the sun', () => {
    const s = wake([0, 0]).space!; expect(s.flatMap((l) => l.path.flat()).every(Number.isFinite)).toBe(true);
    for (const l of s) { const far = l.path[l.path.length - 1]; expect(gap(far[0], 180)).toBeLessThan(91); }
    for (const x of MOON.extras!) expect(x.note(T('2026-12-24'))).not.toMatch(/NaN|undefined|Invalid/);
  });
});
test('charts', () => {
  for (const h of [dayChart(), airChart(), quakeChart()]) { expect(h).toMatch(/chart-svg/); expect(h).not.toMatch(/NaN|undefined|Infinity|null/); }
  for (const c of Object.values(DAY_CURVES)) expect(c.length).toBe(96);
  expect(readDay('0', 48)).toMatch(/12:00.*1\d\d °C/); expect(readQuakes(QUAKE_MONTHS.length - 1)).toContain('September 1977'); for (let h = 0; h < 24; h++) expect(readAir(h)).not.toMatch(/null|NaN/);
  expect(AIR.ar[7]!).toBeGreaterThan(50 * AIR.ar[2]!); // argon let go at sunrise
  expect(AIR.he[1]!).toBeGreaterThan(5 * AIR.he[12 + 2]!);
});
test('polar caps cover from 85° to each pole and point at the right rows of the picture', () => {
  for (const pole of [1, -1] as const) {
    const c = capMesh(pole); let top = 0;
    for (let i = 0; i < c.positions.length / 3; i++) { const lat = c.positions[i * 3 + 1]; expect(Math.abs(lat)).toBeGreaterThan(84.8); expect(Math.sign(lat)).toBe(pole); expect(c.texCoords[i * 2 + 1]).toBeCloseTo((90 - lat) / 180, 5); top = Math.max(top, Math.abs(lat)); }
    // Every triangle that has any size runs counterclockwise seen from outside, so the far pole's can be left out.
    const at = (i: number) => { const [lon, lat] = [c.positions[i * 3], c.positions[i * 3 + 1]].map((v) => (v * Math.PI) / 180); return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]; };
    for (let i = 0; i < c.indices.length; i += 3) { const [p, q, r] = [0, 1, 2].map((n) => at(c.indices[i + n])), u = q.map((v, n) => v - p[n]), w = r.map((v, n) => v - p[n]); expect((u[0] * w[1] - u[1] * w[0]) * pole).toBeGreaterThan(-1e-12); }
    expect(top).toBe(90); expect(Math.max(...c.indices)).toBeLessThan(c.positions.length / 3);
  }
});
test('nothing breaks before the maps arrive', () => { const k = { maps: read('maps'), heat: read('heat') }; setMoonMaps(null); expect(moonReady()).toBe(false); expect(groundTemp(0, 0, 0)).toBeNull(); expect(magnetic(0, 0)).toBeNull(); expect(iceShare(0, 89)).toBeNull(); setMoonMaps(k); expect(extra('wake').globe).toBe(true); });
