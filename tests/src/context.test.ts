import { describe, expect, test } from 'vitest';
import { angleBetween, craftAt, fmtDistance, gridLabels, gridLines, groupNearby, labelRows, RADIUS_KM, scaleBar, trackPaths, type TrackRow } from '../../src/context';
import { BODIES } from '../../src/planets';

const M = 60_000;
describe('spacecraft tracks', () => {
  const track: TrackRow[] = [[0, 170, 10, 300], [4 * M, 178, 12, 302], [8 * M, -174, 14, 304]];
  test('positions interpolate along the track, across the antimeridian', () => {
    expect(craftAt(track, 2 * M)).toEqual([174, 11, 301]);
    const p = craftAt(track, 6 * M)!;
    expect(p[0]).toBeCloseTo(-178); // 178 → -174 is 8° east, not 352° west
    expect(craftAt(track, -M)).toEqual([170, 10, 300]);
    expect(craftAt(track, 99 * M)).toEqual([-174, 14, 304]);
    expect(craftAt([], 0)).toBeNull();
  });
  test('tracks split into past and future at now, and break at ±180°', () => {
    const { past, future } = trackPaths(track, 2 * M);
    expect(past).toEqual([[[170, 10], [174, 11]]]);
    // 178 → -174 reaches the antimeridian a quarter of the way along (lat 12 → 14): both parts meet there.
    expect(future).toEqual([[[174, 11], [178, 12], [180, 12.5]], [[-180, 12.5], [-174, 14]]]);
  });
  test('westward crossings meet at the antimeridian too', () => {
    const west: TrackRow[] = [[0, -178, 0, 1], [4 * M, 178, 4, 1]];
    expect(trackPaths(west, -M).future).toEqual([[[-178, 0], [-178, 0], [-180, 2]], [[180, 2], [178, 4]]]);
  });
  test('a point exactly on the antimeridian is not doubled', () => {
    const on: TrackRow[] = [[0, 179, 0, 1], [4 * M, -180, 1, 1], [8 * M, -179, 2, 1]];
    expect(trackPaths(on, 0).future).toEqual([[[179, 0], [180, 1]], [[-180, 1], [-179, 2]]]);
  });
  test('distances read naturally', () => {
    expect(fmtDistance(302)).toBe('302 km up');
    expect(fmtDistance(5_900_000)).toBe('5.9 million km');
    expect(fmtDistance(146_855_260)).toBe('0.98 AU');
  });
  test('overlapping markers share one label', () => {
    const g = groupNearby([{ lon: 0, lat: 1, name: 'Earth' }, { lon: 0.1, lat: 1.05, name: 'SOHO' }, { lon: 72, lat: -6, name: 'STEREO-A' }]);
    expect(g.map((x) => x.name)).toEqual(['Earth, SOHO', 'STEREO-A']);
    // across the antimeridian too
    expect(groupNearby([{ lon: 179.5, lat: 0, name: 'a' }, { lon: -179.5, lat: 0, name: 'b' }])).toHaveLength(1);
  });
});

describe('orientation and scale', () => {
  test('grid: parallels and meridians every 30°, equator and prime meridian marked', () => {
    const lines = gridLines(30);
    expect(lines.filter((l) => l.main)).toHaveLength(2);
    expect(lines).toHaveLength(5 + 12);
    const labels = gridLabels(30).map((l) => l.text);
    expect(labels).toContain('0°');
    expect(labels).toContain('90°E');
    expect(labels).toContain('60°S');
    expect(labels).toContain('N pole ↑');
  });
  test('scale bar picks a round length that fits', () => {
    expect(scaleBar(10, 100)).toMatchObject({ km: 1000, px: 100, label: '1,000 km' });
    expect(scaleBar(13, 100)).toMatchObject({ km: 1000 });
    expect(scaleBar(3000, 100)).toMatchObject({ km: 200000, label: '200,000 km' });
    expect(scaleBar(30000, 100).label).toBe('2 million km');
  });
  test('great-circle angle', () => {
    expect(angleBetween([0, 0], [90, 0])).toBeCloseTo(Math.PI / 2);
    expect(angleBetween([0, 0], [0, 90])).toBeCloseTo(Math.PI / 2);
  });
  test('every world has a radius', () => {
    for (const b of BODIES) expect(RADIUS_KM[b.id], b.id).toBeGreaterThan(5);
  });
});

describe('labelRows', () => {
  test('puts labels of nearby points under one another and leaves far ones alone', () => {
    const at = (lon: number, lat: number) => ({ lon, lat });
    expect(labelRows([at(0, 0), at(3, 1), at(2, -1), at(90, 0), at(0, 40)])).toEqual([0, 1, 2, 0, 0]);
    expect(labelRows([at(179, 0), at(-179, 0)])).toEqual([0, 1]);
  });
});
