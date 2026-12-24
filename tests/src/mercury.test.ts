// Mercury: the sun overhead against JPL Horizons, the 3:2 spin, modeled temperature, field and bubble, maps against known places, charts.
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { measureLegend, measurePixels } from '../../src/giants';
import { aluminum, bubble, bubbleSize, crust, dayChart, fieldLines, gravity, groundTemp, heatPoles, basins, circleAround, hollows, iceShare, magnesium, magnetic, MERCURY, mercuryReady, mercurySky, readDay, readSodium, setMercuryMaps, sodiumChart, sulfur, sunLon, sunText, sunTrack, vents } from '../../src/mercury';
import { BASINS } from '../../src/mercury-basins.gen';
import { COLDEST, DAY_CURVES, HOLLOWS, VENTS } from '../../src/mercury.gen';
import { heightsFor } from './heights';

const T = (s: string) => Date.parse(s), gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180), read = (n: string) => new Uint8Array(fs.readFileSync(`public/mercury/${n}.bin`));
beforeAll(() => { setMercuryMaps({ maps: read('maps'), heat: read('heat') }); heightsFor('mercury'); });
afterAll(() => setMercuryMaps(null));

describe('sky', () => {
  // Horizons counts Mercury's longitudes to the west.
  test.each([['2026-12-24T12:00Z', 270.425617, -0.02603, 0.466695869777], ['2012-06-01T00:00Z', 179.406783, 0.031344, 0.309990451303], ['1974-03-29T20:47Z', 99.32244, -0.02857, 0.465594597299]])('the sun is overhead where JPL Horizons has it, %s', (d, west, lat, au) => {
    const s = mercurySky(T(d)); expect(gap(s.sun[0], 360 - west)).toBeLessThan(0.1); expect(Math.abs(s.sun[1] - lat)).toBeLessThan(0.02); expect(Math.abs(s.au - au)).toBeLessThan(0.0005);
  });
  test('the day of the cycle gives back the longitude under the sun, at any date', () => {
    for (let t = T('1974-01-01'); t < T('2030-01-01'); t += 37.3 * 86400_000) { const s = mercurySky(t); expect(s.day).toBeGreaterThanOrEqual(0); expect(s.day).toBeLessThan(176); expect(gap(sunLon(s.day), s.sun[0]), new Date(t).toISOString()).toBeLessThan(0.6); }
  });
  test('the sun backs up near the closest pass and only there', () => {
    const moves = Array.from({ length: 88 }, (_, d) => ((sunLon(d + 0.5) - sunLon(d - 0.5) + 540) % 360) - 180); expect(moves[0]).toBeGreaterThan(0); expect(moves[44]).toBeLessThan(-3); expect(moves.filter((m) => m > 0).length).toBeLessThan(10);
    expect(gap(sunLon(88), 180)).toBeLessThan(1); expect(sunText(T('2026-12-24'))).not.toContain('backward'); let near = T('2012-04-01'); for (let t = near; t < T('2012-07-01'); t += 6 * 3600_000) if (mercurySky(t).au < mercurySky(near).au) near = t; expect(sunText(near)).toContain('backward'); expect(sunTrack(T('2026-01-01')).length).toBe(7);
  });
});

describe('maps', () => {
  test('temperature: over 400 °C at a hot longitude, milder at 90°, below −160 °C before dawn', () => {
    expect(groundTemp(0, 0, 0)!).toBeGreaterThan(400); expect(groundTemp(0, 0, 0)!).toBeLessThan(440); expect(groundTemp(180, 0, 88)!).toBeCloseTo(groundTemp(0, 0, 0)!, 0);
    const mild = Math.max(...DAY_CURVES.warm); expect(mild).toBeGreaterThan(270); expect(mild).toBeLessThan(330); expect(Math.min(...DAY_CURVES.hot)).toBeLessThan(-160); expect(Math.min(...DAY_CURVES.hot)).toBeGreaterThan(-200);
    expect(groundTemp(30, 40, 20)).toBeCloseTo(groundTemp(30, -40, 20)!, 5); expect(groundTemp(0, 90, 0)!).toBeLessThan(0);
    for (const day of [0, 60, 87.5, 88.5, 130, 175.9]) { const lon = sunLon(day); expect(groundTemp(lon, 0, day)!, String(day)).toBeGreaterThan(groundTemp(lon + 180, 0, day)! + 350); }
    for (let d = 0.5; d < 176; d++) expect(Math.abs(groundTemp(20, 80, d)! - groundTemp(20, 80, d + 0.01)!)).toBeLessThan(5);
  });
  test('field: about three times as strong in the north, 1% of Earth’s; lines start and end on the ground', () => {
    expect(magnetic(0, 90) / magnetic(0, -90)).toBeCloseTo(3.27, 1); expect(magnetic(0, 0)).toBeGreaterThan(170); expect(magnetic(0, 90)).toBeLessThan(750);
    const l = fieldLines(); expect(l.length).toBe(36);
    for (const { path } of l) { expect(path.length).toBeGreaterThan(20); expect(path[0][2]).toBeLessThan(200_000); expect(path[path.length - 1][2]).toBeLessThan(200_000); expect(path[0][1]).toBeGreaterThan(path[path.length - 1][1]); expect(Math.abs(path[0][1])).toBeGreaterThan(30); }
  });
  test('gravity and crust', () => {
    expect(gravity(162, 31)!).toBeGreaterThan(80); let k = 0, a = 0; for (let y = -89.5; y < 90; y++) for (let x = -179.5; x < 180; x += 3) { const w = Math.cos(y * Math.PI / 180); k += crust(x, y)! * w; a += w; } expect(k / a).toBeCloseTo(35, 0);
  });
  test('rock: Caloris has much aluminum and little magnesium; sulfur has gaps in the north', () => {
    expect(aluminum(162, 31)!).toBeGreaterThan(aluminum(-90, 35)!); expect(magnesium(162, 31)!).toBeLessThan(magnesium(-90, 35)!);
    const gaps = (lat: number) => { let n = 0; for (let x = -179.5; x < 180; x++) if (sulfur(x, lat) == null) n++; return n; }; expect(gaps(75)).toBeGreaterThan(gaps(-40) + 50);
  });
  test('ice: near the poles only, more of it closer in, and inside craters known to be bright to radar', () => {
    expect(iceShare(0, 0)).toBeNull(); expect(iceShare(0, 74)).toBeNull();
    const mean = (lat: number) => { let s = 0; for (let x = -179; x < 180; x += 2) s += iceShare(x, lat) ?? 0; return s / 180; };
    for (const s of [1, -1]) { expect(mean(88 * s)).toBeGreaterThan(mean(77 * s)); expect(mean(77 * s)).toBeLessThan(25); }
    expect(iceShare(148.9, 88.82)!).toBeGreaterThan(50); expect(COLDEST).toBeLessThan(-230); // Tolkien
  });
  test('all paint, with legends', () => {
    for (const m of MERCURY.measures) {
      const px = measurePixels(m, m.frame?.(T('2020-01-01'))); let on = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) on++;
      const share = (on / px.length) * 4; if (m.id === 'ice') { expect(share).toBeGreaterThan(0.15); expect(share).toBeLessThan(0.18); } else expect(share, m.id).toBeGreaterThan(m.id === 'sulfur' ? 0.75 : 0.99);
      expect(measureLegend(m, 0) + m.note + m.when).not.toMatch(/undefined|NaN|null/);
    }
  });
});

test('places and the bubble', () => {
  expect(hollows().dots!.length).toBe(HOLLOWS.length); expect(HOLLOWS.reduce((s, h) => s + h[2], 0)).toBe(6299); expect(vents().dots!.length).toBe(VENTS.length); expect(VENTS.length).toBe(56);
  expect(Math.abs(VENTS[0][0] - 35.9) + Math.abs(VENTS[0][1] - 64.3)).toBeLessThan(1);
  for (const d of [hollows(), vents(), heatPoles(), basins()]) expect(JSON.stringify(d)).not.toMatch(/NaN|undefined|null/);
  expect(bubbleSize(0.3075) * 1.45).toBeCloseTo(1.34, 1); expect(bubbleSize(0.4667) * 1.45).toBeCloseTo(1.54, 1);
  const s = bubble([0, 0], 0.39).space!; expect(s.flatMap((l) => l.path.flat()).every(Number.isFinite)).toBe(true); expect(s[0].path[0][2] / 6371_000).toBeGreaterThan(0.4); expect(s[0].path[0][2] / 6371_000).toBeLessThan(0.52);
  for (const x of MERCURY.extras!) for (const t of ['1974-03-29', '2012-06-01', '2026-12-24']) expect(x.note(T(t))).not.toMatch(/NaN|undefined|Invalid/);
});
test('charts', () => {
  for (const h of [dayChart(), sodiumChart()]) { expect(h).toMatch(/chart-svg/); expect(h).not.toMatch(/NaN|undefined|Infinity|null/); }
  expect(readDay('hot', 88)).toMatch(/Noon.*4\d\d °C/); expect(readDay('warm', 88)).toMatch(/Noon.*(2[789]|3[0-3])\d °C/); expect(readDay('mid', 87)).toContain('1 Earth day before');
  for (const k of ['hot', 'mid', 'warm', 'sixty', 'polar']) for (let i = 0; i <= 176; i++) expect(readDay(k, i)).not.toMatch(/NaN|undefined/);
  for (let b = 0; b < 24; b++) expect(readSodium(b)).not.toMatch(/null|NaN/);
});
test('nothing breaks before the maps arrive', () => { const k = { maps: read('maps'), heat: read('heat') }; setMercuryMaps(null); expect(mercuryReady()).toBe(false); expect(groundTemp(0, 0, 0)).toBeNull(); expect(crust(0, 0)).toBeNull(); expect(iceShare(0, 89)).toBeNull(); setMercuryMaps(k); });

test('basins: circles have the right size, also around a pole, and Caloris is where it should be', () => {
  const RAD = Math.PI / 180, far = (a: number[], b: number[]) => Math.acos(Math.min(1, Math.sin(a[1] * RAD) * Math.sin(b[1] * RAD) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((a[0] - b[0]) * RAD))) * 2439.4;
  for (const [lat, lon] of [[0, 0], [30, 179], [88, 40], [-70, -100]]) for (const p of circleAround(lat, lon, 500)) expect(far(p, [lon, lat])).toBeCloseTo(500, 3);
  const [lat, lon, km] = BASINS.find((b) => b[3] === 'Caloris')!;
  expect(Math.abs(lat - 31)).toBeLessThan(3); expect(Math.abs(lon - 162)).toBeLessThan(3); expect(km).toBeGreaterThan(1400);
  for (const b of BASINS) expect(b[2]).toBeGreaterThan(300);
});
