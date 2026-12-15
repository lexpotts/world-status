// Mission history: the catalog stays consistent with the worlds we draw, and "who was there when"
// answers known cases.
import { describe, expect, test } from 'vitest';
import { MISSIONS, MOMENTS, missionsFor, presentAt, sitesAt, SOL0, SOL_MS } from '../../shared/missions.mjs';
import { BODIES } from '../../src/planets';
import { axis, fmtYears, jumpTime, timeline, traverseAt } from '../../src/missions';

const ids = new Set(BODIES.map((b) => b.id));
const t = (iso: string) => Date.parse(iso);

describe('mission catalog', () => {
  test('ids are unique; every period and site is on a world we have, with valid dates in order', () => {
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(MISSIONS.length);
    for (const m of MISSIONS) {
      expect(m.at?.length || m.sites?.length, m.id).toBeTruthy();
      for (const a of m.at ?? []) {
        expect(ids.has(a.body), `${m.id} → ${a.body}`).toBe(true);
        expect(Number.isFinite(t(a.from)), `${m.id} from`).toBe(true);
        if (a.to) expect(t(a.to), `${m.id} ${a.body} ${a.from}`).toBeGreaterThanOrEqual(t(a.from));
        if (a.closest) expect(t(a.closest)).toBeGreaterThan(t(a.from));
      }
      for (const s of m.sites ?? []) {
        expect(ids.has(s.body), `${m.id} site → ${s.body}`).toBe(true);
        expect(Math.abs(s.lat)).toBeLessThanOrEqual(90);
        expect(Math.abs(s.lon)).toBeLessThanOrEqual(180);
        if (s.end) expect(t(s.end), m.id).toBeGreaterThanOrEqual(t(s.at));
      }
      if (m.horizons) expect(m.horizons, m.id).toMatch(/^-\d+$/);
    }
    for (const [body, list] of Object.entries(MOMENTS)) {
      expect(ids.has(body)).toBe(true);
      for (const [iso] of list) expect(Number.isFinite(t(iso))).toBe(true);
    }
  });
  test('every world except the Sun has at least one visitor', () => {
    for (const b of BODIES.filter((x) => !x.sun)) expect(missionsFor(b.id).length, b.id).toBeGreaterThan(0);
  });
  test('who was there: known moments', () => {
    const names = (body: string, iso: string) => presentAt(body, t(iso)).map((p) => p.mission.name);
    expect(names('moon', '1969-07-20T21:00Z')).toContain('Apollo 11');
    expect(names('mars', '1976-08-10T00:00Z')).toEqual(expect.arrayContaining(['Viking 1', 'Viking 2']));
    expect(names('titan', '2005-01-14T10:00Z')).toEqual(['Cassini', 'Huygens']);
    expect(names('io', '1979-03-05T12:00Z')).toEqual(['Voyager 1']);
    expect(names('ceres', '2020-01-01T00:00Z')).toEqual([]);
  });
  test('landers appear when they land and stay; "active" ends at last contact', () => {
    const viking = (iso: string) => sitesAt('mars', t(iso)).find((s) => s.mission.id === 'viking1');
    expect(viking('1976-07-01T00:00Z')).toBeUndefined();
    expect(viking('1977-01-01T00:00Z')?.active).toBe(true);
    expect(viking('1990-01-01T00:00Z')?.active).toBe(false);
    expect(sitesAt('mars', Date.now()).find((s) => s.mission.id === 'curiosity')?.active).toBe(true);
  });
  test('sol numbering matches known dates', () => {
    // Earth dates in NASA's raw-image archive: Curiosity sol 1000 = 2015-05-30; Perseverance sol 1 = 2021-02-19.
    const day = (rover: 'MSL' | 'M20', sol: number) => new Date(SOL0[rover] + (sol + 0.5) * SOL_MS).toISOString().slice(0, 10);
    expect(day('MSL', 1000)).toBe('2015-05-30');
    expect(day('M20', 1)).toBe('2021-02-19');
  });
});

describe('timeline', () => {
  test('rows are oldest first; open-ended missions run to now', () => {
    const now = t('2026-12-14T00:00Z');
    const rows = timeline('mars', now);
    expect(rows[0].mission.name).toBe('Mariner 4');
    const mro = rows.find((r) => r.mission.id === 'mro')!;
    expect(mro.to).toBe(now);
    expect(fmtYears(mro.from, mro.to, now)).toBe('2006–');
    const ax = axis(rows, now);
    expect(ax.pos(ax.from)).toBe(0);
    expect(ax.pos(now)).toBe(1);
    expect(ax.ticks.length).toBeGreaterThanOrEqual(3);
    expect(ax.ticks.length).toBeLessThanOrEqual(8);
  });
  test('jumping to a mission lands on the event, in whole hours, after it happened', () => {
    const jump = (id: string, body: string) => timeline(body).find((r) => r.mission.id === id)!.jump;
    expect(new Date(jump('apollo11', 'moon')).toISOString()).toBe('1969-07-20T21:00:00.000Z'); // landed 20:17
    expect(new Date(jump('voyager1', 'io')).toISOString()).toBe('1979-03-05T12:00:00.000Z'); // closest 12:05
    expect(new Date(jump('huygens', 'titan')).toISOString()).toBe('2005-01-14T10:00:00.000Z'); // descent 09:06
    expect(jump('mro', 'mars')).toBe(t('2006-03-11T22:00Z')); // first day in orbit
    // An orbiter that ended in a crash years later jumps to its arrival, not its end.
    expect(jump('messenger', 'mercury')).toBe(t('2008-01-14T19:00Z'));
    expect(new Date(jump('viking1', 'mars')).toISOString()).toBe('1976-07-20T12:00:00.000Z'); // a lander: its landing, not orbit arrival
    expect(jump('chandrayaan2', 'moon')).toBe(t('2019-08-21T04:00Z')); // an orbiter whose lander crashed: arrival
    expect(jumpTime([])).toBeGreaterThan(0);
  });
  test('rover position at a time: the waypoints driven by then', () => {
    const rows: [number, number, number, number][] = [[10, 1, 1, 0], [20, 2, 2, 0.5], [30, 3, 3, 1]];
    expect(traverseAt(rows, 5)).toEqual({ path: [], at: null, km: null });
    expect(traverseAt(rows, 25)).toEqual({ path: [[1, 1], [2, 2]], at: [2, 2], km: 0.5 });
  });
});
