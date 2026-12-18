import { describe, expect, test } from 'vitest';
import { activeTags, reportColor, sightingTip, tagAt, trackPieces, type Sighting, type Tagged } from '../../src/marine';

const H = 3600_000;
const a: Tagged = { id: '1', name: 'Blue Whale', group: 'whale', t0: 0, pts: [0, 179, 0, 24, -179, 2, 24 * 30, -170, 5, 24 * 31, -169, 5] };

describe('tagged animals', () => {
  test('position is interpolated the short way over the antimeridian', () => {
    const [lon, lat] = tagAt(a, 12 * H)!;
    expect(Math.abs(lon)).toBeCloseTo(180);
    expect(lat).toBeCloseTo(1);
    expect(tagAt(a, 24 * 31 * H)).toEqual([-169, 5]);
  });
  test('claims nothing before, after, or inside a long silence', () => {
    expect([-1, 24 * 10, 24 * 32].map((h) => tagAt(a, h * H))).toEqual([null, null, null]);
    expect(trackPieces(a).at(-1)).toEqual([[-170, 5], [-169, 5]]);
  });
  test('tracks are cut at the antimeridian, meeting at the same latitude', () => {
    expect(trackPieces(a).slice(0, 2)).toEqual([[[179, 0], [180, 1]], [[-180, 1], [-179, 2]]]);
    const jumps = trackPieces(a).flatMap((p) => p.slice(1).map((q, i) => Math.abs(q[0] - p[i][0])));
    expect(Math.max(...jumps)).toBeLessThan(180);
  });
  test('a trail ends at the animal', () => {
    const [r] = activeTags([a], 12 * H + 24 * 30 * H);
    expect(r.trail.at(-1)!.at(-1)).toEqual(r.at);
    expect(activeTags([a], 24 * 40 * H)).toEqual([]);
  });
});

test('sighting text is escaped and says when the position is blurred', () => {
  const s: Sighting = [1, 0, 0, 0, '<b>x', null, 28, 'me', false, true, null];
  const html = sightingTip(s, 2 * H);
  expect(html).toContain('&lt;b&gt;x');
  expect(html).toMatch(/found dead · 2 h ago/);
  expect(html).toMatch(/within about 28 km/);
});
test('Southern Residents stand apart from other orcas', () => {
  expect(reportColor('Southern Resident Orca')).not.toBe(reportColor('Orca'));
});
