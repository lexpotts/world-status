// What only Saturn has: its magnetic bubble, Enceladus's gas, auroras and lightning storms.
import { describe, expect, test } from 'vitest';
import { fromLonLat, dot } from '../../src/geomagnetic';
import { sliceMesh } from '../../src/giants';
import { NEPTUNE, SATURN, URANUS } from '../../src/outer';
import { auroraOval, bubbleChart, bubbleSize, edgeAt, gasAt, gasChart, gasColor, LIGHTNING, SATURN_EXTRAS, shockAt, stormChart, stormMoment, stormsAt } from '../../src/saturn';
import { EDGE_DAYS, EDGE_NOSE, SHOCK_NOSE } from '../../src/saturn.gen';

const extra = (id: string) => SATURN_EXTRAS.find((x) => x.id === id)!, T = (s: string) => Date.parse(s);
const RAD = Math.PI / 180;

describe('magnetic bubble', () => {
  test('usual size matches what others found: edge 21 to 27 radii out, shock beyond it all the way around', () => {
    expect(EDGE_NOSE[1]).toBeGreaterThan(21);
    expect(EDGE_NOSE[1]).toBeLessThan(27);
    for (let a = 0; a <= 120; a += 10) expect(shockAt(SHOCK_NOSE[1])(a * RAD)).toBeGreaterThan(edgeAt(EDGE_NOSE[1])(a * RAD));
  });
  test('uses the crossings of the day when there are some, the usual size when not', () => {
    const [d, nose] = EDGE_DAYS[100], b = bubbleSize(Date.UTC(2004, 0, 1 + d, 12));
    expect(b).toMatchObject({ edge: nose, days: 0 });
    expect(bubbleSize(T('2026-12-23')).days).toBeNull();
    for (const [x] of EDGE_DAYS) { const s = bubbleSize(Date.UTC(2004, 0, 1 + x, 12)); expect(s.shock).toBeGreaterThan(s.edge); }
  });
  test('opens toward the sun', () => {
    const { space } = extra('bubble').draw(T('2026-01-01'), [40, 10]), sun = fromLonLat(40, 10);
    const nose = space![0].path[0];
    expect(dot(fromLonLat(nose[0], nose[1]), sun)).toBeCloseTo(1, 6);
    expect(nose[2] / 6371200 + 1).toBeCloseTo(EDGE_NOSE[1], 3);
    expect(extra('bubble').draw(0, null)).toEqual({});
  });
});

describe('gas from Enceladus', () => {
  test('is thickest near its orbit, thins outward and away from the equator', () => {
    expect(gasAt(4, 0)!).toBeGreaterThan(40);
    expect(gasAt(4, 0)!).toBeGreaterThan(5 * gasAt(10, 0)!);
    expect(gasAt(5, 0)!).toBeGreaterThan(2 * gasAt(5, 15)!);
    expect(gasAt(2, 0)).toBeNull();
    expect(gasColor(null)[3]).toBe(0);
    expect(gasColor(0.5)[3]).toBe(0);
  });
  test('a slice stands from north to south at one longitude', () => {
    const m = sliceMesh(90, 2.4, 12, 45);
    expect([...m.positions.slice(0, 2)]).toEqual([90, 45]);
    expect(m.positions[m.positions.length - 2]).toBe(-45);
    expect(Math.max(...m.indices)).toBeLessThan(m.positions.length / 3);
    expect(m.vertexCount % 3).toBe(0);
  });
});

describe('auroras', () => {
  test('ring the poles, off center toward 3 in the morning', () => {
    const o = auroraOval([1, 15.2, 1.5], 20), low = o.reduce((a, b) => (b[1] < a[1] ? b : a)), high = o.reduce((a, b) => (b[1] > a[1] ? b : a));
    expect(low[1]).toBeCloseTo(90 - 16.7, 1);
    expect(high[1]).toBeCloseTo(90 - 13.7, 1);
    expect(low[0]).toBeCloseTo(-115, -0.5); // 135° west of the noon side
    expect(Math.max(...auroraOval([-1, 16.1, 2.5], 20).map((p) => p[1]))).toBeCloseTo(-90 + 18.6, 1);
  });
  test('no piece jumps across the map', () => {
    for (const lon of [-170, 0, 77]) for (const g of extra('aurora').draw(0, [lon, 5]).ground!) for (let i = 1; i < g.path.length; i++) expect(Math.abs(g.path[i][0] - g.path[i - 1][0])).toBeLessThan(180);
  });
});

describe('lightning storms', () => {
  test('twelve: nine at 35°S, one each at the equator, 35°N and 50°N', () => {
    expect(LIGHTNING.map((s) => s.lat).sort((a, b) => a - b)).toEqual([...Array(9).fill(-35), 0, 35, 50]);
  });
  test('found by date, first and last day included', () => {
    expect(stormsAt(T('2008-03-01')).map((s) => s.name)).toEqual(['F']);
    expect(stormsAt(T('2011-08-27T23:00Z')).map((s) => s.name)).toEqual(['J']);
    expect(stormsAt(T('2011-08-28T00:00Z'))).toEqual([]);
    expect(stormsAt(T('2026-01-01'))).toEqual([]);
    for (const s of LIGHTNING) expect(stormsAt(stormMoment(s))).toContain(s);
  });
  test('says why nothing is shown', () => {
    expect(extra('storms').note(T('2026-01-01'))).toContain('Not known');
    expect(extra('storms').note(T('2006-10-01'))).toContain('No storm');
    expect(extra('storms').note(T('2011-03-01'))).toContain('Great White Spot');
  });
});

test('charts draw without gaps, and only Saturn has these', () => {
  for (const h of [stormChart(), bubbleChart(), gasChart()]) expect(h).not.toMatch(/NaN|undefined|Infinity/);
  expect(new Set(SATURN.charts.map((c) => c.id)).size).toBe(4);
  for (const g of [URANUS, NEPTUNE]) for (const id of ['storms', 'gas']) expect((g.extras ?? []).map((x) => x.id)).not.toContain(id);
});
