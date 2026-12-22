import { describe, expect, test } from 'vitest';
import type { Wind } from '../../src/geomagnetic';
import { bubbleDiagram, bubbleLines, bubbleState, fieldLines, sideView, splitDateLine } from '../../src/magnetosphere';

const wind = (speed: number, density: number, bz: number): Wind => ({ t: 0, arrives: 0, speed, density, bz, pressure: 1.6726e-6 * density * speed * speed });
const calm = wind(400, 5, 1), storm = wind(900, 25, -20), faint = wind(300, 0.3, 0);
const now = new Date('2026-12-22T13:00:00Z');

test('paths are cut at the date line, meeting at the same latitude', () => {
  expect(splitDateLine([[170, 0], [-170, 10]])).toEqual([[[170, 0], [180, 5]], [[-180, 5], [-170, 10]]]);
  expect(splitDateLine([[180, 0], [-179, 1]]).flat().every((p) => p.every(Number.isFinite))).toBe(true);
});

test('field lines follow the date and always land', () => {
  const old = fieldLines(Date.UTC(1900, 0, 1)), cur = fieldLines(now.getTime());
  expect(old.poles[0].at[0]).not.toBeCloseTo(cur.poles[0].at[0], 0);
  expect(cur.lines).toHaveLength(72);
  for (const l of cur.lines) { expect(l.reach).toBeLessThan(6.8); for (const end of [l.path[0], l.path.at(-1)!]) expect(end[2]).toBeCloseTo(0, 0); }
  // The legend's distances are what the lines reach.
  for (const [i, L] of [1.4, 2, 2.8, 3.8, 5, 6.3].entries()) for (const l of cur.lines.slice(i * 12, i * 12 + 12)) expect(Math.abs(l.reach / L - 1)).toBeLessThan(0.08);
});

describe('the bubble', () => {
  test.each([['calm', calm], ['storm', storm], ['faint wind', faint]])('%s draws without gaps in the numbers', (_n, w) => {
    expect(bubbleDiagram(w, now)).not.toMatch(/NaN|Infinity|undefined/);
    for (const l of bubbleLines(w, now)) for (const p of l.path) expect(p.every(Number.isFinite)).toBe(true);
  });
  test('says what the wind is doing', () => {
    expect(bubbleState(storm).squeeze).toMatch(/outside/);
    expect(bubbleState(storm).door).toMatch(/Wide open/);
    expect(bubbleState(calm).squeeze).toMatch(/usual/);
    expect(bubbleState(faint).squeeze).toMatch(/Swollen/);
  });
  test('the side view has the Sun to the left', () => {
    const v = sideView(new Date('2026-03-20T12:00:00Z')); // Sun over ~0°E, 0°N
    expect(v.center[0]).toBeGreaterThan(85);
    expect(v.center[0]).toBeLessThan(95);
    expect(Math.abs(v.bearing)).toBeLessThan(1);
  });
});
