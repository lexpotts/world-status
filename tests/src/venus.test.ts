// Venus: the sun against JPL Horizons, ground air against known figures, cloud pictures by date, winds, balloons, the solar wind boundary, charts.
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { measureLegend, measurePixels, measureWhen } from '../../src/giants';
import { airAt, balloons, BUBBLE, cloudBright, cloudTemp, cloudWind, crust, downChart, height, localHour, nearestPicture, pictureTime, readDown, setPicture, setVenusMaps, sunTrack, VENUS, venusReady, venusSun, volcanoes, WAVE, windChart } from '../../src/venus';
import { BALLOONS, IR_TIMES, PROBES, PROBE_WINDS, UV_TIMES, VOLCANO_COUNT, WIND_YEARS } from '../../src/venus.gen';

const T = (s: string) => Date.parse(s), gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const extra = (id: string) => VENUS.extras!.find((x) => x.id === id)!, measure = (id: string) => VENUS.measures.find((m) => m.id === id)!;
beforeAll(() => setVenusMaps(new Uint8Array(fs.readFileSync('public/venus/maps.bin'))));
afterAll(() => setVenusMaps(null));

describe('the sun', () => {
  test.each([['2026-12-23T12:00Z', 340.893, -2.479], ['2016-10-26T15:00Z', 61.652, 2.418], ['1978-12-09T19:00Z', 238.316, -1.656]])('overhead where JPL Horizons has it, %s', (d, lon, lat) => {
    const s = venusSun(T(d)); expect(gap(s[0], lon)).toBeLessThan(0.05); expect(s[1]).toBeCloseTo(lat, 2);
  });
  test('moves east 3° a day, and the track covers the moment', () => {
    expect(venusSun(T('2020-01-02'))[0] - venusSun(T('2020-01-01'))[0]).toBeCloseTo(3.08, 1);
    const k = sunTrack(T('2020-01-01')); expect(k[0][0]).toBeLessThan(T('2020-01-01')); expect(k[k.length - 1][0]).toBeGreaterThan(T('2020-01-01'));
  });
  test('probes landed at the time of day the panel says', () => {
    const at = (d: string, lon: number) => localHour(lon, venusSun(T(d))[0]);
    expect(at('1978-12-09T19:00Z', -56)).toBeGreaterThan(6); expect(at('1978-12-09T19:00Z', -56)).toBeLessThan(10); // large
    expect(at('1978-12-09T19:00Z', -42)).toBeGreaterThan(6); expect(at('1978-12-09T19:00Z', -42)).toBeLessThan(10); // day
    for (const lon of [56.7, 4.8]) expect(at('1978-12-09T19:00Z', lon) < 6 || at('1978-12-09T19:00Z', lon) > 18).toBe(true);
    expect(at('1985-06-15T03:00Z', 177.67)).toBeLessThan(6); // Vega 2, before dawn
  });
});

describe('the ground', () => {
  test('heights: Maxwell Montes on top, plains near zero', () => {
    expect(height(3, 65)!).toBeGreaterThan(9); expect(Math.abs(height(-20, 30)!)).toBeLessThan(2.5); expect(height(194.6 - 360, 0.5)!).toBeGreaterThan(3);
  });
  test('air: the standard atmosphere’s figures, within the spread of the probes', () => {
    const a = airAt(0); expect(a.celsius).toBeGreaterThan(458); expect(a.celsius).toBeLessThan(468); expect(a.bar).toBeGreaterThan(89); expect(a.bar).toBeLessThan(94); expect(a.density).toBeGreaterThan(62); expect(a.density).toBeLessThan(67);
    const b = airAt(10); expect(b.celsius).toBeGreaterThan(376); expect(b.celsius).toBeLessThan(392); expect(b.bar).toBeCloseTo(47, -1);
    for (let z = -2.5; z < 11; z += .5) { expect(airAt(z + .5).celsius).toBeLessThan(airAt(z).celsius); expect(airAt(z + .5).bar).toBeLessThan(airAt(z).bar); }
  });
  test('crust and volcanoes', () => {
    expect(crust(3, 65)!).toBeGreaterThan(50); expect(crust(-20, 30)!).toBeLessThan(35); expect(VOLCANO_COUNT).toBeGreaterThan(85000);
    let sum = 0, area = 0; for (let y = -89.5; y < 90; y++) for (let x = -179.5; x < 180; x++) { const w = Math.cos(y * Math.PI / 180); sum += volcanoes(x, y)! * w; area += w; }
    expect(sum / area * 4602).toBeGreaterThan(VOLCANO_COUNT * .93); expect(sum / area * 4602).toBeLessThan(VOLCANO_COUNT * 1.07); // per 100,000 km² over the whole planet
  });
});

describe('clouds', () => {
  test('pictures: in order, found by date, and as many files as times', () => {
    for (const [k, times] of [['u', UV_TIMES], ['i', IR_TIMES]] as const) {
      expect(times.length).toBeGreaterThan(60); expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(fs.readdirSync('public/venus/clouds').filter((f) => f.startsWith(k)).length).toBe(times.length);
      expect(nearestPicture(k, pictureTime(k, 7) + 1000)).toBe(7); expect(nearestPicture(k, T('1990-01-01'))).toBe(0); expect(nearestPicture(k, T('2030-01-01'))).toBe(times.length - 1);
    }
    expect(Math.abs(pictureTime('i', nearestPicture('i', WAVE)) - WAVE)).toBeLessThan(3600_000); // the giant wave's own picture
    expect(measureWhen(measure('uv'), T('2026-12-23'))).toMatch(/seen .* years from the selected time/); expect(measureWhen(measure('uv'), pictureTime('u', 3))).not.toContain('selected');
  });
  test('values come only from the picture asked for, and only where it saw', () => {
    const gray = new Uint8Array(720 * 360); gray[180 * 720 + 360] = 255; gray[180 * 720 + 361] = 5; setPicture('u', 4, gray);
    expect(cloudBright(0.2, -0.2, 4)).toBe(100); expect(cloudBright(0.7, -0.2, 4)).toBeNull(); expect(cloudBright(0.2, -0.2, 5)).toBeNull(); expect(measure('uv').picture!.has(4)).toBe(true); expect(measure('uv').picture!.has(5)).toBe(false);
    const warm = new Uint8Array(360 * 180).fill(138); setPicture('i', 0, warm); expect(cloudTemp(10, 10, 0)!).toBeCloseTo(-43, 0);
  });
  test('wind: about 95 m/s to the west by day, unseen at night', () => {
    expect(cloudWind(0, 0, 0)!).toBeGreaterThan(85); expect(cloudWind(0, 0, 0)!).toBeLessThan(105); expect(cloudWind(180, 0, 0)).toBeNull();
    expect(localHour(30, 0)).toBe(10); expect(localHour(-30, 0)).toBe(14);
    for (const r of WIND_YEARS) { expect(r[1]).toBeGreaterThan(75); expect(r[1]).toBeLessThan(110); }
  });
});

test('balloons: launched on the night side near 177° E, carried west into daylight, clickable in flight', () => {
  for (const b of BALLOONS) { expect(Math.abs(gap(b[0][1]!, 177))).toBeLessThan(5); expect(gap(b[0][1]!, b[b.length - 1][1]!)).toBeGreaterThan(80); for (const r of b) { expect(r[4]!).toBeGreaterThan(55); expect(r[4]!).toBeLessThan(80); } }
  const now = balloons(T('1985-06-12T02:00Z')); expect(now.dots![0].tip).toContain('moving west at'); expect(now.dots![1].tip).toContain('last reading');
  expect(now.dots![0].tip + now.dots![1].tip + now.ground![0].tip).not.toMatch(/NaN|undefined/);
});
test('solar wind boundary: 2.14 radii to the side, about 1.4 toward the sun, always outside the inner edge', () => {
  expect(BUBBLE.shock(Math.PI / 2)).toBeCloseTo(2.14, 2); expect(BUBBLE.shock(0)).toBeGreaterThan(1.3); expect(BUBBLE.shock(0)).toBeLessThan(1.5);
  for (let a = 0; a < 2.6; a += .1) expect(BUBBLE.shock(a)).toBeGreaterThan(BUBBLE.edge(a));
  expect(extra('bubble').draw(0, [20, 2]).space!.flatMap((l) => l.path.flat()).every(Number.isFinite)).toBe(true);
});
describe('panel', () => {
  test('measurements paint, with legends', () => {
    setPicture('u', 0, new Uint8Array(720 * 360).fill(99)); setPicture('i', 0, new Uint8Array(360 * 180).fill(99));
    for (const m of VENUS.measures) {
      const px = measurePixels(m, m.picture ? 0 : m.frame?.(T('2020-01-01'))); let on = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) on++;
      if (m.id === 'wind') { expect(on / px.length * 4).toBeGreaterThan(.08); expect(on / px.length * 4).toBeLessThan(.45); } else expect(on / px.length * 4, m.id).toBeGreaterThan(.99);
      expect(measureLegend(m, 0)).not.toMatch(/undefined|NaN/); expect(m.note).not.toMatch(/undefined|NaN/);
    }
  });
  test('charts and probes', () => {
    for (const h of [windChart(), downChart()]) { expect(h).toMatch(/chart-svg/); expect(h).not.toMatch(/NaN|undefined|Infinity/); }
    for (const [k, p] of Object.entries(PROBES)) for (let i = 1; i < p.length; i++) { expect(p[i][0], k).toBeLessThan(p[i - 1][0]); expect(p[i][2], k).toBeGreaterThan(p[i - 1][2]); }
    for (const w of Object.values(PROBE_WINDS)) expect(Math.abs(w[w.length - 1][1])).toBeLessThan(4);
    expect(readDown('day', 60)[1]).toContain('wind'); expect(readDown('vega2', 0)[1]).toMatch(/46\d °C/);
    for (const x of VENUS.extras!) { expect(x.note(0)).not.toMatch(/NaN|undefined/); expect(JSON.stringify(x.draw(T('2020-01-01'), [0, 0]))).not.toMatch(/NaN|null/); }
  });
  test('nothing breaks before the maps arrive', () => { setVenusMaps(null); expect(venusReady()).toBe(false); expect(height(0, 0)).toBeNull(); expect(cloudWind(0, 0, 0)).toBeNull(); expect(measure('temp').value(0, 0)).toBeNull(); });
});
