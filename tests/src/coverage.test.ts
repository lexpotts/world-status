import { describe, expect, test } from 'vitest';
import { GIBS_BACKUP, GIBS_DATED } from '../../shared/gibs-layers.mjs';
import { covers, dateInfo, DATES, imageryDay, imageryIso, imagerySource, nearestTime, rangesOf, rangeText, type Range, type Remote } from '../../src/coverage';
import { LAYERS } from '../../src/layers';
import type { Ctx, RasterDef } from '../../src/types';

const T = (s: string) => Date.parse(s), H = 3600_000, DAY = 24 * H;
const now = T('2026-12-22T13:30Z');
const terra: Range[] = [[T('2000-02-24'), T('2000-08-07')], [T('2022-10-23'), T('2026-12-03')]]; // last day: 2 Dec
const remote: Remote = {
  gibs: { [GIBS_DATED.truecolor[0]]: terra, [GIBS_DATED.sst[0]]: [[T('2002-06-01'), T('2026-12-22')]], [GIBS_DATED['merra-t'][0]]: [[T('1980-01-01'), T('2026-11-01')]] },
  archive: { aircraft: [[T('2026-12-18T22:20Z'), T('2026-12-18T23:42Z')], [T('2026-12-22T12:50Z'), T('2026-12-22T14:41Z')]], ships: [[T('2026-12-20T10:05Z'), T('2026-12-20T10:55Z')]] },
};

test('every layer says what dates it has, and nothing else does', () => {
  expect(Object.keys(DATES).sort()).toEqual(LAYERS.map((l) => l.id).sort());
});
test('dated satellite layers ask NASA for the day the app says it shows', async () => {
  for (const [id, [layer, level]] of Object.entries(GIBS_DATED)) {
    const def = LAYERS.find((l) => l.id === id) as RasterDef;
    const urls = await def.tiles({ date: '2026-12-21', time: null, imageDay: (x: string) => (x === id ? '2026-12-02' : undefined) } as unknown as Ctx);
    expect((urls as string[])[0], id).toContain(`/${layer}/default/2026-12-02/GoogleMapsCompatible_Level${level}/`);
  }
});

describe('satellite days', () => {
  test('live shows the newest day there is, but never today’s half-filled one', () => {
    expect(imageryIso(imageryDay(terra, null, now)!)).toBe('2026-12-02');
    expect(imageryIso(imageryDay([[T('2020-01-01'), T('2026-12-23')]], null, now)!)).toBe('2026-12-21');
  });
  test('a layer that fills in slowly waits a day longer live, but not for a chosen day', () => {
    const all: [number, number][] = [[T('2020-01-01'), T('2026-12-26')]];
    const gap = imageryDay(all, null, now)! - imageryDay(all, null, now, 'chlorophyll')!;
    expect(gap).toBe(86400_000);
    expect(imageryIso(imageryDay(all, T('2026-12-21T05:00Z'), now, 'chlorophyll')!)).toBe('2026-12-21');
  });
  test('a chosen time gets its own day or nothing', () => {
    expect(imageryIso(imageryDay(terra, T('2026-12-02T23:00Z'), now)!)).toBe('2026-12-02');
    expect(imageryDay(terra, T('2026-12-03T00:00Z'), now)).toBeNull();
    expect(imageryDay(terra, T('2010-01-01'), now)).toBeNull();
  });
  test('monthly products ask for the first of the month', () => {
    expect(imageryIso(imageryDay(rangesOf('merra-t', remote, now)!, null, now)!, 'month')).toBe('2026-10-01');
  });
});

describe('stand-in satellites', () => {
  const aqua = GIBS_BACKUP.truecolor[0][0];
  const both: Remote = { ...remote, gibs: { ...remote.gibs, [aqua]: [[T('2022-04-17'), T('2026-12-23')]] } };
  test('take over from the day the usual satellite stops, and only then', () => {
    const live = imageryDay(rangesOf('truecolor', both, now)!, null, now);
    expect(imageryIso(live!)).toBe('2026-12-21');
    expect(imagerySource('truecolor', both, live)).toEqual(GIBS_BACKUP.truecolor[0]);
    expect(imagerySource('truecolor', both, T('2026-12-02'))).toEqual(GIBS_DATED.truecolor);
    expect(imagerySource('truecolor', null, null)).toEqual(GIBS_DATED.truecolor);
    expect(dateInfo('truecolor', both, null, now, null).state).toBe('current');
  });
  test('each stands in for a layer that exists', () => { for (const id of Object.keys(GIBS_BACKUP)) expect(GIBS_DATED[id], id).toBeTruthy(); });
});

describe('nearest data', () => {
  test('goes back first, and forward only when there is nothing earlier', () => {
    expect(nearestTime(terra, now, true)).toBe(T('2026-12-02T12:00Z'));
    expect(nearestTime(terra, T('2010-01-01'), true)).toBe(T('2000-08-06T12:00Z'));
    expect(nearestTime(terra, T('1990-01-01'), true)).toBe(T('2000-02-24T12:00Z'));
  });
  test('lands on a whole hour that the range really covers', () => {
    const t = nearestTime(rangesOf('ships', remote, now)!, T('2026-12-21'), false);
    expect(t).toBeNull(); // 10:05–10:55 holds no whole hour, and "now" is not one either
    const a = nearestTime(rangesOf('aircraft', remote, now)!, T('2026-12-20'), false)!;
    expect(a).toBe(T('2026-12-18T23:00Z'));
    expect(covers(rangesOf('aircraft', remote, now)!, a)).toBe(true);
    expect(nearestTime([[T('2026-12-01'), T('2026-12-02')]], now, false)).toBe(T('2026-12-01T23:00Z'));
  });
});

describe('what the panel says', () => {
  test('imagery from weeks ago is marked old, with a way to its date', () => {
    expect(dateInfo('truecolor', remote, null, now, null)).toMatchObject({ state: 'old', shown: T('2026-12-02'), jump: T('2026-12-02T12:00Z') });
  });
  test('yesterday’s imagery counts as current when live', () => {
    expect(dateInfo('sst', remote, null, now, null).state).toBe('current');
  });
  test('a time without data offers the nearest that has some', () => {
    expect(dateInfo('truecolor', remote, T('2026-12-10'), now, null, 'no data')).toMatchObject({ state: 'missing', jump: T('2026-12-02T12:00Z') });
    expect(dateInfo('radar', remote, T('2026-12-10'), now, null, 'no data this far back')).toMatchObject({ state: 'missing', jump: T('2026-12-22T12:00Z') });
  });
  test('a finished archive is missing today and leads back to its end', () => {
    const r: Remote = { gibs: {}, archive: { tags: [[T('2002-06-26T23:00Z'), T('2025-12-31T23:00Z')], [T('2026-03-06T12:00Z'), T('2026-03-23T12:00Z')]] } };
    expect(dateInfo('tags', r, null, now, {})).toMatchObject({ state: 'missing', jump: T('2026-03-23T11:00Z') });
    expect(dateInfo('tags', r, T('2006-08-15'), now, {}).state).toBe('current');
    expect(dateInfo('tags', r, T('2026-02-01'), now, {})).toMatchObject({ state: 'missing', jump: T('2025-12-31T22:00Z') });
  });
  test('a live feed that is down offers what was recorded; a missing key offers nothing', () => {
    expect(dateInfo('aircraft', remote, null, now, null, 'feed down').jump).toBe(T('2026-12-22T13:00Z'));
    expect(dateInfo('aircraft', remote, null, now, null, 'needs API key').jump).toBeNull();
  });
  test('whale reports: before recording began, go to the end of its first day, not its empty first minute', () => {
    const r: Remote = { gibs: {}, archive: { 'whales:acartia': [[T('2026-12-12'), T('2026-12-23')]] } };
    expect(dateInfo('whale-reports', r, T('2026-12-05'), now, null, 'no data').jump).toBe(T('2026-12-12T23:00Z'));
  });
  test('nothing is claimed before the date lists arrive, or for layers without dates', () => {
    expect(dateInfo('truecolor', null, null, now, null)).toMatchObject({ state: 'current', jump: null });
    expect(dateInfo('elevation', remote, null, now, null).state).toBe('timeless');
  });
  test('ranges read plainly', () => {
    expect(rangeText('truecolor', terra, now)).toBe('24 Feb 2000 to 2 Dec 2026, with 1 gap');
    expect(rangeText('merra-t', rangesOf('merra-t', remote, now), now)).toBe('Jan 1980 to Oct 2026');
    expect(rangeText('radar', rangesOf('radar', remote, now), now)).toBe('22 Dec 2026, 11:30 to now');
    expect(rangeText('nightlights', null, now)).toBe('2016 composite (same at any time)');
  });
});
