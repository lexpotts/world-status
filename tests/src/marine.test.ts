import { describe, expect, test } from 'vitest';
import { SPECIES } from '../../src/animals';
import { activeTags, lastFix, reportColor, sightingTip, tagAt, tagCard, trackKm, trackPieces, type Sighting, type Tagged } from '../../src/marine';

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

describe('animal card', () => {
  test('gives the last position received by the end of the selected day', () => {
    expect(lastFix(a, 23 * H)).toEqual({ t: 0, at: [179, 0] });
    expect(lastFix(a, -1)).toBeNull();
    const html = tagCard(a, 24 * H + 5 * H); // day 2: one fix at its start
    expect(html).toContain('End of day');
    expect(html).toContain('received 1970-01-02 00:00 UTC');
    expect(html).toContain('2.00°N 179.00°W');
  });
  test('says so when nothing was received that day, or the animal was not tracked', () => {
    expect(tagCard(a, 24 * 10 * H)).toMatch(/not known.*nothing received that day; last heard 1970-01-02/);
    expect(tagCard(a, 24 * 400 * H)).toContain('wasn’t being tracked on 1971-02-05');
  });
  test('always gives the last known position; without a date, nothing about a day', () => {
    const html = tagCard(a, null);
    expect(html).toContain('5.00°N 169.00°W');
    expect(html).not.toContain('End of day');
  });
  test('distance takes the short way over the antimeridian and skips the silence', () => {
    expect(trackKm(a)).toBeGreaterThan(400);
    expect(trackKm(a)).toBeLessThan(440);
  });
  test('a source without times of day says so, and credits itself', () => {
    const v: Tagged = { ...a, id: 'vultures:GF5', src: 'vultures', name: 'Griffon Vulture', called: 'GF5', dateOnly: true, t0: Date.UTC(2026, 2, 14, 12), pts: [0, 20, 43, 24, 20, 43.5] };
    const card = tagCard(v, Date.UTC(2026, 2, 14, 18));
    expect(card).toContain('time of day not given');
    expect(card).not.toMatch(/received|12:00/);
    expect(card).toContain('CC BY 4.0');
    expect(card).not.toContain('vultures:');
    expect(tagCard({ ...v, src: 'deltatrack', id: 'deltatrack:7', called: 'Ruben', dateOnly: undefined }, null)).toContain('Ruben');
  });
  test('species notes look right', () => {
    expect(Object.keys(SPECIES)).toHaveLength(40);
    for (const [sci, note] of Object.values(SPECIES)) { expect(sci).toMatch(/^[A-Z][a-z]+ [a-z]+$/); expect(note.length).toBeGreaterThan(30); }
  });
});
