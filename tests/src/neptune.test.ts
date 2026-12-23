// What only Neptune has: its field turned at its own speed, auroras, its magnetic bubble, clouds, dark spots and heat pictures.
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { auroraRings, BUBBLE, cloudAt, cloudChart, fieldTurn, heatPanel, NEPTUNE_EXTRAS, PATCH, spotChart, SPOTS, turnError } from '../../src/neptune';
import { CLOUDS, HEAT_YEARS, SUN_UV } from '../../src/neptune.gen';
import { NEPTUNE } from '../../src/outer';
import { OUTER_MAPS } from '../../src/outer.gen';
import { edgeAt, shockAt } from '../../src/uranus';

const RAD = Math.PI / 180, T = (s: string) => Date.parse(s), FLYBY = T('1989-08-25T04:00Z'), WEBB = T('2023-06-22T14:02Z');
const apart = (a: [number, number], b: [number, number]) => Math.acos(Math.min(1, Math.sin(a[1] * RAD) * Math.sin(b[1] * RAD) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((a[0] - b[0]) * RAD))) / RAD;
const extra = (id: string) => NEPTUNE_EXTRAS.find((x) => x.id === id)!;

describe('where the field points', () => {
  test('in place at the flyby, slipping 4.8° west a day', () => {
    expect(fieldTurn(FLYBY)).toBeCloseTo(0, 6);
    expect(fieldTurn(FLYBY + 86400_000)).toBeCloseTo(-4.76, 1);
  });
  test('says when the direction is lost', () => {
    expect(turnError(FLYBY)).toBe(0);
    expect(turnError(WEBB)).toBe(40);
    expect(turnError(T('2005-01-01'))).toBe(180);
    expect(extra('aurora').note(FLYBY)).toContain('right to about 1°');
    expect(extra('aurora').note(T('2026-12-23'))).toContain('is a guess');
    expect(NEPTUNE.measures.filter((m) => m.turns).map((m) => m.id)).toEqual(['field']);
  });
  test('on 22 June 2023 the southern auroral band runs through the patch JWST saw', () => {
    // The paper finds the same match with its own field contours; this checks our longitudes.
    const lon = (x: number) => (((x + fieldTurn(WEBB)) % 360) + 360) % 360, middle = auroraRings()[1].map((r) => r.map(([x, y]) => [lon(x), y]));
    const inside = middle.map((r) => r.filter(([x, y]) => x > PATCH.west && x < PATCH.east && y > PATCH.south && y < PATCH.north).length / r.length);
    expect(Math.max(...inside)).toBeGreaterThan(0.4);
  });
});

test('auroral rings are smooth and cross the map cleanly', () => {
  for (const pair of auroraRings()) for (const r of pair) for (let i = 1; i < r.length; i++) expect(apart(r[i], r[i - 1])).toBeLessThan(25);
  const late = extra('aurora').draw(T('2024-01-01'), null).ground!, early = extra('aurora').draw(T('1990-01-01'), null).ground!;
  for (const g of [...late, ...early]) for (let i = 1; i < g.path.length; i++) expect(Math.abs(g.path[i][0] - g.path[i - 1][0])).toBeLessThanOrEqual(180);
  expect(late.some((g) => g.tip.includes('James Webb'))).toBe(true);
  expect(early.some((g) => g.tip.includes('James Webb'))).toBe(false);
});

test('the shock stays outside the bubble', () => {
  for (let a = 0; a <= 110; a += 10) expect(shockAt(BUBBLE.shock)(a * RAD)).toBeGreaterThan(edgeAt(BUBBLE.edge)(a * RAD));
  expect(extra('bubble').draw(0, [10, -20]).space!.length).toBeGreaterThan(20);
});

test('clouds follow the published cycle, and the years line up', () => {
  // Chavez et al. 2023: most cloud around 2002 and 2015, least around 1996, 2007 and 2020.
  const near = (y: number) => CLOUDS.filter(([c]) => Math.abs(c - y) <= 1.6).map(([, v]) => v);
  expect(Math.max(...near(2002))).toBe(100);
  expect(Math.max(...near(2015))).toBeGreaterThan(2 * Math.min(...near(2007)));
  expect(Math.min(...near(2020))).toBeLessThan(20);
  expect(CLOUDS).toHaveLength(28);
  expect(new Set(CLOUDS.map(([y]) => Math.floor(y))).size).toBe(28);
  expect(SUN_UV.every(([, v]) => v > 5 && v < 10)).toBe(true);
  expect(cloudAt(1999)).toContain('clouds not measured');
});

test('dark spots agree with the ones marked on our maps', () => {
  const s = SPOTS.find(([n]) => n === 'North 2018')!;
  for (const m of OUTER_MAPS.neptune) if (m.dark) {
    const y = +m.date.slice(0, 4) + (+m.date.slice(5, 7) - 1) / 12, lat = s[3] + ((s[4] - s[3]) * (y - s[1])) / (s[2] - s[1]);
    expect(Math.abs(m.dark[1] - lat), m.date).toBeLessThan(8);
  }
});

test('charts and notes have no gaps', () => {
  for (const h of [cloudChart(), spotChart(), heatPanel(), ...NEPTUNE_EXTRAS.flatMap((x) => ['1989-08-25', '2023-06-22', '2026-12-23', '1960-01-01'].map((d) => x.note(T(d))))]) expect(h).not.toMatch(/NaN|undefined/);
  expect(HEAT_YEARS).toEqual([2009, 2018, 2020]);
  expect(fs.existsSync('public/neptune/heat.png')).toBe(true);
});
