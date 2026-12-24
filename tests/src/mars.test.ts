// Mars: its calendar and sun, the baked weather and ground maps against known facts, quakes, frost, the solar wind boundary, charts.
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { measureLegend, measurePixels, measureWhen } from '../../src/giants';
import { BUBBLE, conic, crust, dust, dustAt, dustChart, dustFrame, frostEdge, groundField, groundTemp, helicopter, MARS as W, marsLoops, marsReady, marsTime, MY24, pressure, roverChart, roverWeather, seasonText, setMarsTables, SOL, STORMS, water, type WeatherRow } from '../../src/mars';
import { DUST_LS, DUST_MEAN, DUST_SOLS, PROFILES } from '../../src/mars.gen';
import { heightsFor } from './heights';

const T = (s: string) => Date.parse(s), DAY = 86400_000;
const lonGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const extra = (id: string) => W.extras!.find((x) => x.id === id)!, chart = (id: string) => W.charts.find((c) => c.id === id)!;
const rows: WeatherRow[] = Array.from({ length: 300 }, (_, i) => [T('2012-08-10T12:00Z') + i * 17 * DAY, i === 5 ? null : -75 + (i % 9), -12 - (i % 7), i === 9 ? null : 800 + (i % 90)]);
const load = () => (heightsFor('mars'), setMarsTables(new Uint8Array(fs.readFileSync('public/mars/maps.bin')), new Uint8Array(fs.readFileSync('public/mars/weather.bin')), rows));
beforeAll(load);
afterAll(() => setMarsTables(null, null, null));

describe('calendar and sun', () => {
  test('the published worked example: 6 January 2000', () => {
    const m = marsTime(T('2000-01-06T00:00:00Z'));
    expect(m.ls).toBeCloseTo(277.187, 1);
    // Midnight by the clock on the prime meridian (23:59:39), with the sun 20 min 40 s behind it: it is noon at 174.7° W.
    expect(lonGap(m.noon, -174.75)).toBeLessThan(0.2);
  });
  test('Mars years and landings', () => {
    expect(marsTime(MY24 - DAY).year).toBe(23); expect(marsTime(MY24 + DAY).year).toBe(24);
    const msl = marsTime(T('2012-08-06T05:18Z')); expect(msl.year).toBe(31); expect(msl.ls).toBeCloseTo(150.7, 0);
    const insight = marsTime(T('2018-11-26T19:53Z')); expect(insight.year).toBe(34); expect(insight.ls).toBeCloseTo(295.5, 0);
    expect(seasonText(T('2012-08-06'))).toContain('northern summer, southern winter');
  });
  test('noon is where JPL Horizons has the sun overhead', () => expect(lonGap(marsTime(1798048800000).noon, 96.891)).toBeLessThan(0.2));
  test('dates of the dust maps agree with the season the archive gives each', () => {
    for (let i = 0; i < DUST_SOLS.length; i += 20) expect(lonGap(marsTime(MY24 + DUST_SOLS[i] * SOL).ls, DUST_LS[i]), String(i)).toBeLessThan(1);
  });
});

describe('weather', () => {
  test('ground temperature follows the sun', () => {
    const t = T('2026-12-23T12:00Z'), { noon } = marsTime(t), at = (h: number, lat = 0) => groundTemp(((noon + h * 15 + 540) % 360) - 180, lat, t)!;
    expect(at(1)).toBeGreaterThan(-15); expect(at(1)).toBeLessThan(35);
    expect(at(-7)).toBeLessThan(-60); // before dawn
    expect(at(1) - at(-7)).toBeGreaterThan(50);
    // Three hours on, the warm patch has moved west by about 44°.
    expect(lonGap(marsTime(t + 3 * 3600_000).noon, noon)).toBeCloseTo(43.8, 0);
  });
  test('no jump from one hour to the next, or across the date line', () => {
    const t = T('2026-05-01'); for (let h = 0; h < 25; h++) expect(Math.abs(groundTemp(20, 10, t + h * 3600_000)! - groundTemp(20, 10, t + (h + 1) * 3600_000)!)).toBeLessThan(30);
    expect(Math.abs(groundTemp(179.9, -30, t)! - groundTemp(-179.9, -30, t)!)).toBeLessThan(2);
  });
  test('pressure: high in Hellas, low on Olympus Mons, right at Curiosity', () => {
    expect(pressure(70, -42, 90)!).toBeGreaterThan(900); expect(pressure(-133.8, 18.65, 90)!).toBeLessThan(450);
    const gale = [0, 60, 150, 260].map((ls) => pressure(137.4, -4.6, ls)!); // rover: about 730 to 925 Pa
    expect(Math.min(...gale)).toBeGreaterThan(550); expect(Math.max(...gale)).toBeLessThan(1000);
    expect(gale[2]).toBeLessThan(gale[0]); expect(gale[2]).toBeLessThan(gale[3]); // lowest in the south's late winter
  });
  test('dust: the two planet-wide storms, and the usual dust outside the record', () => {
    expect(STORMS.map((t) => new Date(t).toISOString().slice(0, 7))).toEqual(['2007-07', '2018-07']);
    const storm = dustFrame(STORMS[1]);
    expect(dust(-5.5, -2, storm)!).toBeGreaterThan(2.5); // over Opportunity
    expect(DUST_MEAN[storm]).toBeGreaterThan(3);
    const now = dustFrame(T('2026-12-23')); expect(now).toBeLessThan(0); expect(dust(0, 0, now)!).toBeLessThan(1.5);
    expect(dustFrame(T('2000-01-01'))).toBeLessThan(0);
    const m = W.measures.find((x) => x.id === 'dust')!;
    expect(measureWhen(m, STORMS[1])).toContain('Jul 2018'); expect(measureWhen(m, T('2026-12-23'))).toContain('usual for the season');
    expect(dustAt(STORMS[0]).text).toContain('Jul 2007');
  });
  test('frost: reaches farthest in each pole’s winter and is gone from the north in its summer', () => {
    expect(frostEdge(0, true, 120)).toBeNull();
    const n = frostEdge(0, true, 300)!, s = frostEdge(0, false, 100)!;
    expect(n).toBeGreaterThan(40); expect(n).toBeLessThan(65); expect(s).toBeLessThan(-40); expect(s).toBeGreaterThan(-65);
    expect(extra('frost').draw(T('2026-12-23'), null).ground!.length).toBeGreaterThan(0);
    for (let d = 0; d < 687; d += 40) expect(extra('frost').note(T('2024-01-01') + d * DAY)).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('the ground', () => {
  test('magnetic field: strong in the south near 180°, weak in Hellas and the north', () => {
    let top = 0, where = [0, 0];
    for (let lat = -89; lat < 90; lat += 1) for (let lon = -180; lon < 180; lon++) { const v = groundField(lon + .5, lat + .5)!; if (v > top) { top = v; where = [lon, lat]; } }
    expect(top).toBeGreaterThan(8000); expect(where[1]).toBeLessThan(-30); expect(Math.abs(where[0])).toBeGreaterThan(130);
    expect(groundField(70, -42)!).toBeLessThan(200); expect(groundField(0, 70)!).toBeLessThan(500);
  });
  test('water only between 50° north and south; crust thin under Hellas, thick under Tharsis', () => {
    expect(water(0, 60)).toBeNull(); expect(water(0, 0)!).toBeGreaterThan(1); expect(water(179.9, 49)!).toBeGreaterThan(1);
    expect(crust(70, -42)!).toBeLessThan(30); expect(crust(-110, 0)!).toBeGreaterThan(70);
  });
  test('loops start and end on the ground, and cluster in the south', () => {
    const l = marsLoops(); expect(l.length).toBeGreaterThan(200);
    for (const { path, shell } of l) { expect(path[0][2]).toBeLessThan(60e3); expect(path[path.length - 1][2]).toBeLessThan(60e3); expect(shell).toBeGreaterThan(150); }
    expect(l.filter((x) => x.path[0][1] < 0).length / l.length).toBeGreaterThan(0.6);
  });
  test('quakes appear once they have happened', () => {
    const n = (d: string) => extra('quakes').draw(T(d), null).dots!.length;
    expect(n('2018-12-01')).toBe(0); expect(n('2019-06-01')).toBe(2); expect(n('2026-12-23')).toBe(20);
    expect(extra('quakes').draw(T('2026-12-23'), null).labels!.every((l) => Math.abs(l.lon) <= 180)).toBe(true);
  });
});

test('solar wind boundary: published distances toward the sun and to the side', () => {
  expect(BUBBLE.edge(0)).toBeCloseTo(1.29, 2); expect(BUBBLE.edge(Math.PI / 2)).toBeCloseTo(1.47, 2);
  expect(BUBBLE.shock(0)).toBeCloseTo(1.64, 2); expect(BUBBLE.shock(Math.PI / 2)).toBeCloseTo(2.62, 2);
  expect(conic(0, 0, 2)(1.2)).toBeCloseTo(2, 5);
  const { space } = extra('bubble').draw(0, [20, 10]); expect(space!.length).toBeGreaterThan(20);
  expect(space!.flatMap((l) => l.path.flat()).every(Number.isFinite)).toBe(true);
});

describe('panel', () => {
  test('every measurement paints, and has a legend and a grid that fits', () => {
    for (const m of W.measures) {
      const px = measurePixels(m, m.frame?.(T('2018-07-11T06:00Z')));
      let on = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) on++;
      expect(on / (px.length / 4), m.id).toBeGreaterThan(m.id === 'water' ? 0.5 : 0.99);
      expect(measureLegend(m, 0)).not.toMatch(/undefined|NaN/);
    }
  });
  test('landing profiles are ordered and fit the gas law', () => {
    for (const [k, p] of Object.entries(PROFILES)) {
      for (let i = 1; i < p.length; i++) { expect(p[i][0], k).toBeLessThan(p[i - 1][0]); expect(p[i][3], k).toBeGreaterThan(p[i - 1][3] * 0.9); }
      // Pressure, density and temperature hang together: gas law for carbon dioxide air (191 J/kg/K), low down.
      const [, kelvin, pa, rho] = p[p.length - 1]; expect(pa / (rho * kelvin * 191), k).toBeCloseTo(1, 0.8);
    }
  });
  test('charts and notes read well, with and without the rover feed', () => {
    for (const c of W.charts) expect(c.html()).toMatch(/chart-svg/);
    for (const h of [dustChart(), roverChart(), chart('descent').html()]) expect(h).not.toMatch(/NaN|undefined|Infinity/);
    expect(roverWeather(rows[3][0] + DAY)).toBe(rows[3]); expect(roverWeather(rows[3][0] + 8 * DAY)).toBeNull();
    expect(extra('weather').note(rows[3][0])).toContain('°C'); expect(extra('weather').note(T('2005-01-01'))).toContain('No reading near');
    setMarsTables(new Uint8Array(1), new Uint8Array(1), null);
    expect(marsReady()).toBe(true); expect(roverChart()).toContain('isn’t available'); expect(extra('weather').draw(0, null)).toEqual({});
    setMarsTables(null, null, null);
    expect(marsReady()).toBe(false); expect(groundTemp(0, 0, 0)).toBeNull(); expect(extra('frost').draw(0, null).ground).toEqual([]);
    load();
  });
});

describe('Ingenuity', () => {
  const at = (d: string) => helicopter(Date.parse(d));
  test('nothing before April 2021; then one more path per flight, ending where it stood', () => {
    expect(at('2021-04-18')).toEqual({});
    expect(at('2021-04-19T12:00Z').ground).toHaveLength(1);
    const all = at('2026-01-01');
    expect(all.ground).toHaveLength(72); expect(all.dots![0].tip).toContain('18 Jan 2024');
    expect(all.dots![0].lon).toBeCloseTo(77.3225, 3); expect(all.dots![0].lat).toBeCloseTo(18.4973, 3);
  });
  test('each path starts where the one before ended, and is as long as the log says for straight flights', () => {
    const p = at('2026-01-01').ground!.map((g) => g.path), M = 59274, k = Math.cos((18.45 * Math.PI) / 180), gap = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * M;
    for (let i = 1; i < 72; i++) expect(gap(p[i - 1][p[i - 1].length - 1], p[i][0]), `flight ${i + 1}`).toBeLessThan(40);
    const long = (l: number[][]) => l.slice(1).reduce((s, x, i) => s + gap(l[i], x), 0);
    expect(Math.abs(long(p[24]) - 704)).toBeLessThan(40); expect(Math.abs(long(p[11]) - 450)).toBeLessThan(40); expect(Math.abs(long(p[12]) - 210)).toBeLessThan(40);
  });
});
