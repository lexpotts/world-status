// What only Uranus has: its field turned to any date, auroras, its magnetic bubble and how it cooled.
import { describe, expect, test } from 'vitest';
import { footprints as feet, makeField, turnLines } from '../../src/giants';
import { URANUS } from '../../src/outer';
import { bubbleSize, coolingChart, edgeAt, fieldTurn, shockAt, SIGHTINGS, turnError, URANUS_EXTRAS } from '../../src/uranus';
import { FIELD_ROWS } from '../../src/outer.gen';
import { COOLING } from '../../src/uranus.gen';

const footprints = (r: number) => feet(makeField(FIELD_ROWS.uranus, 1986), r);
const RAD = Math.PI / 180, T = (s: string) => Date.parse(s);
const apart = (a: [number, number], b: [number, number]) => Math.acos(Math.min(1, Math.sin(a[1] * RAD) * Math.sin(b[1] * RAD) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((a[0] - b[0]) * RAD))) / RAD;
const extra = (id: string) => URANUS_EXTRAS.find((x) => x.id === id)!;

describe('where the field points', () => {
  test('in place at the flyby, a full turn against the maps every 4.3 years, good to 5° now', () => {
    expect(fieldTurn(T('1986-01-24T18:00Z'))).toBeCloseTo(0, 6);
    expect(fieldTurn(T('1987-01-24T18:00Z'))).toBeCloseTo(83.4, 1);
    expect(turnError(T('2026-12-23'))).toBeGreaterThan(4);
    expect(turnError(T('2026-12-23'))).toBeLessThan(5);
  });
  test('every aurora Hubble saw, wound back to 1986, is by the magnetic pole Voyager 2 found', () => {
    // Checks our signs and longitudes over 25 to 29 years. The spin itself comes from Hubble's auroras, so this is not fully independent of it.
    const [a, b] = footprints(5);
    for (const s of SIGHTINGS) {
      const near = Math.min(...[...a, ...b].map((p) => apart(p, [s.lon, s.lat])));
      expect(near, new Date(s.t).toISOString()).toBeLessThan(25);
    }
    const lons = SIGHTINGS.filter((s) => s.lat > 0).map((s) => s.lon); // 2012 and 2014, the same pole
    expect(lons).toHaveLength(6);
    expect(Math.max(...lons) - Math.min(...lons)).toBeLessThan(25);
    expect(Math.abs(lons.reduce((x, y) => x + y) / 6 - URANUS.magnet.poles.north[0])).toBeLessThan(15);
  });
  test('turning the lines moves them east and leaves no jumps across the map', () => {
    const plain = URANUS.magnet.lines(), moved = turnLines(plain, 100);
    expect(moved).toHaveLength(plain.length);
    const d = moved[3].path[5][0] - plain[3].path[5][0];
    expect((d + 360) % 360).toBeCloseTo(100, 6);
    expect(moved[3].path[5].slice(1)).toEqual(plain[3].path[5].slice(1));
    for (const l of moved) for (const g of l.ground) for (let i = 1; i < g.length; i++) expect(Math.abs(g[i][0] - g[i - 1][0])).toBeLessThanOrEqual(180);
    expect(URANUS.measures.filter((m) => m.turns).map((m) => m.id)).toEqual(['field']);
  });
});

test('auroral rings circle the magnetic poles, tighter for lines that reach further', () => {
  const [near, far] = [footprints(5), footprints(20)];
  for (const k of [0, 1]) {
    const mid = (r: [number, number][]) => { const v = r.slice(1).map(([lo, la]) => [Math.cos(la * RAD) * Math.cos(lo * RAD), Math.cos(la * RAD) * Math.sin(lo * RAD), Math.sin(la * RAD)]).reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]); return [Math.atan2(v[1], v[0]) / RAD, Math.asin(v[2] / Math.hypot(...v)) / RAD] as [number, number]; };
    const size = (r: [number, number][]) => r.reduce((s, p) => s + apart(p, mid(r)), 0) / r.length;
    expect(size(far[k])).toBeLessThan(size(near[k]));
    expect(size(near[k])).toBeLessThan(45);
  }
  const d = extra('aurora').draw(T('2026-12-23'), null);
  expect(d.dots).toHaveLength(8);
  for (const g of d.ground!) for (let i = 1; i < g.path.length; i++) expect(Math.abs(g.path[i][0] - g.path[i - 1][0])).toBeLessThanOrEqual(180);
});

test('bubble: as Voyager 2 met it, by year from the wind, and the usual size after that', () => {
  expect(bubbleSize(T('1986-01-24T18:00Z'))).toEqual({ edge: 17.3, shock: 23.5, from: 'voyager' });
  expect(bubbleSize(T('2010-06-01'))).toMatchObject({ edge: 24.6, from: 'wind' });
  expect(bubbleSize(T('2026-12-23'))).toMatchObject({ edge: 22.2, from: 'usual' });
  for (let a = 0; a <= 110; a += 10) expect(shockAt(23.5)(a * RAD)).toBeGreaterThan(edgeAt(17.3)(a * RAD));
  expect(extra('bubble').draw(0, [10, 60]).space!.length).toBeGreaterThan(20);
  for (const t of ['1986-01-25', '2000-01-01', '2026-01-01', '1960-01-01']) for (const x of URANUS_EXTRAS) expect(x.note(T(t))).not.toMatch(/NaN|undefined/);
});

test('cooling: from 750 K to under 500 K', () => {
  expect(COOLING[0]).toEqual([1986.2, 750]);
  expect(COOLING[COOLING.length - 1][1]).toBeLessThan(500);
  expect(COOLING.every(([y], i) => !i || y > COOLING[i - 1][0])).toBe(true);
  expect(coolingChart()).not.toMatch(/NaN|undefined/);
});
