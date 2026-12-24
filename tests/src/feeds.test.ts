import { describe, expect, test } from 'vitest';
import { FEED_LAYERS, outline, since, weatherWords, type Feed, type Row } from '../../src/feeds';
import type { Ctx } from '../../src/types';

const now = Date.parse('2026-12-24T06:00:00Z'), H = 3600_000;
const ctx = { now: new Date(now), time: null, selection: null } as unknown as Ctx;
const layer = (id: string) => FEED_LAYERS.find((l) => l.id === id)!;
const feed = (rows: Partial<Row>[]): Feed => ({ feed: 'x', time: now, rows: rows.map((r, i) => ({ id: String(i), lon: 1, lat: 2, t: now, name: 'N', ...r })) });

test('bare rows never break a layer or print "undefined"', () => {
  for (const l of FEED_LAYERS) {
    const d = feed([{ t: now - H }]);
    expect(() => l.render(d, ctx), l.id).not.toThrow();
    const tip = l.tooltip!(d.rows[0], d, now)!;
    expect(tip, l.id).not.toMatch(/undefined|NaN|null/);
    for (const p of l.atlas!(d, ctx)) { expect(p.color, l.id).toHaveLength(4); expect(p.size, l.id).toBeGreaterThan(0); }
  }
});
test('text from outside is escaped', () => {
  for (const l of FEED_LAYERS) { const d = feed([{ name: '<img src=x>', area: '<b>', next: '<i>', from: '<a>', to: '<a>', site: '<s>', type: '<t>', country: '<c>', severity: '<v>', kind: '<k>', hazard: '<h>', agency: '<g>' }]); expect(l.tooltip!(d.rows[0], d, now), l.id).not.toMatch(/<(img|a|i|s|t|c|v|k|h|g)>|<img/); }
});
describe('outlines', () => {
  test('close, and have a point at least every degree', () => {
    const [p] = outline([[0, 0], [10, 0], [10, 5], [0, 5]]);
    expect(p[0]).toEqual([0, 0]); expect(p[p.length - 1]).toEqual([0, 0]);
    for (let i = 1; i < p.length; i++) expect(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])).toBeLessThan(1.01);
  });
  test('split at ±180° and meet exactly on it', () => {
    const parts = outline([[175.5, 60], [190.5, 60], [190.5, 70], [175.5, 70]]);
    expect(parts.length).toBeGreaterThan(1);
    for (const q of parts) for (let i = 1; i < q.length; i++) expect(Math.abs(q[i][0] - q[i - 1][0])).toBeLessThan(2);
    expect(parts[0][parts[0].length - 1]).toEqual([180, 60]); expect(parts[1][0]).toEqual([-180, 60]);
  });
});
test('expired warnings go; fireballs from after the chosen moment are not shown yet', () => {
  const n = (id: string, rows: Partial<Row>[]) => [...layer(id).atlas!(feed(rows), ctx)].length;
  expect(n('sigmets', [{ until: now - H }, { until: now + H }])).toBe(1);
  expect(n('fireballs', [{ t: now + H }, { t: now - H }])).toBe(1);
});
test('words', () => {
  expect(since(-26 * H)).toBe('in 26 h'); expect(since(40_000)).toBe('40 s ago');
  expect(weatherWords('-SHRA BR')).toBe('rain, mist'); expect(weatherWords('+TSRA')).toBe('thunderstorm, rain'); expect(weatherWords()).toBe('');
});
