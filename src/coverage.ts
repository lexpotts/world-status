import { GIBS_DATED, gibsSources } from '../shared/gibs-layers.mjs';

// Which times each layer has data for, and which moment the data on screen is from.
// Satellite days come from NASA's own lists and archived times from the relay (/api/coverage);
// the rest is fixed knowledge about each source. All ranges are [from, to) in ms, sorted.

export type Range = [number, number];
/** What /api/coverage answers. */
export interface Remote { gibs: Record<string, Range[]>; archive: Record<string, Range[]> }

const MIN = 60_000, H = 3600_000, DAY = 24 * H;
const D = (iso: string) => Date.parse(iso);

export interface Dates {
  /** Doesn't change with the selected time: what it is instead ("2016 mosaic"). */
  fixed?: string;
  /** Computed or cataloged for any moment. */
  any?: string;
  /** Relay archive source (see ARCHIVE_REACH in server/coverage.mjs). */
  archive?: string;
  /** The source itself always has the last this-many ms (0 = only right now). */
  last?: number;
  from?: number;
  /** End of a finished or predicted dataset. Unset with `from` = still growing. */
  to?: number;
  /** A growing dataset runs this far behind. */
  lag?: number;
  /** Daily imagery: days that need this much longer than the others to fill in; live waits for them. */
  wait?: number;
  /** How exact a date is worth showing. */
  step?: 'month' | 'day' | 'time';
  /** The moment loaded data is really from, when it says so. */
  dataTime?: (data: any, t: number) => number | null | undefined;
  /** Going forward to the start of the data, go this much further: it fills up through its first day. */
  settle?: number;
  /** Shown instead of nothing when the selected time is outside the ranges. */
  outside?: string;
}
const gfs = (level: string): Dates => ({ archive: `gfs:${level}`, last: 10 * DAY, dataTime: (g) => g.validTime });
const FIXED = (fixed: string): Dates => ({ fixed });
const ANY = (any: string): Dates => ({ any });
const DAILY: Dates = { step: 'day' }; // satellite days, from GIBS_DATED

const FEED = (id: string): Dates => ({ archive: `feed:${id}`, last: 0 }); // recorded by the relay
export const DATES: Record<string, Dates> = {
  military: FEED('military'), trains: FEED('trains'), stations: FEED('stations'), sondes: FEED('sondes'), rivers: FEED('rivers'), 'air-sensors': FEED('air'), sigmets: FEED('sigmets'), 'flight-limits': FEED('flight-limits'), waves: FEED('waves'), tides: FEED('tides'), radiation: FEED('radiation'), tsunami: FEED('tsunami'), 'volcano-alerts': FEED('volcano-alerts'), 'us-alerts': FEED('alerts'), 'ocean-sensors': FEED('ocean'),
  'past-tsunamis': ANY('About 1600 BCE to now'), 'past-quakes': ANY('About 2000 BCE to now'), disasters: { from: D('2015-01-01') }, fireballs: { from: D('1988-04-15') }, launches: ANY('Any date, and 30 days ahead'),
  ...Object.fromEntries(Object.keys(GIBS_DATED).map((id) => [id, DAILY])),
  'merra-t': { step: 'month' }, chlorophyll: { step: 'day', wait: DAY },
  aircraft: { archive: 'aircraft', last: 0 }, ships: { archive: 'ships', last: 0 },
  'vessel-traffic': { from: D('2012-01-01'), lag: 4 * DAY, step: 'day' },
  'sat-stations': { archive: 'tle:stations', last: 14 * DAY }, 'sat-visual': { archive: 'tle:visual', last: 14 * DAY },
  'sat-gps-ops': { archive: 'tle:gps-ops', last: 14 * DAY }, 'sat-starlink': { last: 14 * DAY }, 'sat-active': { last: 14 * DAY },
  'sat-trails': ANY('Follows the satellite layers'),
  fires: { archive: 'fires:viirs', last: 6 * DAY }, lava: { archive: 'fires:viirs', last: 6 * DAY },
  quakes: { from: D('1900-01-01') }, eonet: { from: D('2000-01-01') }, volcanoes: { from: D('1960-01-01') },
  tags: { archive: 'tags', outside: 'all tracks, 2002–2026' },
  'sightings-whales': ANY('Any past date'), 'sightings-sharks': ANY('Any past date'),
  'whale-reports': { archive: 'whales:acartia', last: 0, settle: 23 * H },
  radar: { last: 2 * H }, 'radar-us': { from: D('1995-01-01') }, 'lightning-americas': { last: 4 * H }, 'lightning-mtg': { from: D('2025-05-30T15:00Z') },
  'geo-ir': { last: 80 * DAY }, 'geo-color': { last: 80 * DAY },
  'wind-surface': gfs('surface'), 'wind-850': gfs('850'), 'wind-250': gfs('250'), 'wind-speed': gfs('surface'), t2m: gfs('t2m'), ozone: gfs('ozone'),
  asteroids: { from: D('1900-01-10') },
  aurora: { archive: 'aurora', last: 45 * MIN }, spacewx: { archive: 'swpc:kp', last: 6 * DAY }, magnetosphere: { archive: 'swpc:wind', last: 6 * DAY },
  'field-lines': { from: D('1900-01-01'), to: D('2030-01-01') },
  globaltemp: { from: D('1850-01-01'), lag: 45 * DAY, step: 'month', dataTime: (d, t) => [...d.months].reverse().find((m: [number, number]) => m[0] <= t)?.[0] },
  'seaice-card': { from: D('1978-10-26'), lag: 2 * DAY, step: 'day', dataTime: (d) => d.north?.date },
  population: FIXED('2020 estimate'), croplands: FIXED('Year 2000'), pastures: FIXED('Year 2000'), 'power-plants': FIXED('2021 list'),
  cables: FIXED('Current list'), radio: FIXED('Current list'), waterways: FIXED('Fixed dataset'), disputed: FIXED('Natural Earth 5.1'), drought: { last: 7 * DAY },
  nightlights: FIXED('2016 composite'), s2cloudless: FIXED('2023 mosaic'), bluemarble: FIXED('2004 mosaic'), 'ice-velocity': FIXED('Multi-year mosaic'),
  elevation: FIXED('Fixed dataset'), terrain3d: FIXED('Fixed dataset'), magnetic: FIXED('Fixed dataset'), gravity: FIXED('Fixed dataset'),
  plates: FIXED('2003 model'), graticule: FIXED('Fixed'), meridians: FIXED('Fixed'),
  'bm-borders': FIXED('Current map'), 'bm-labels': FIXED('Current map'), 'bm-roads': FIXED('Current map'),
  daynight: ANY('Any time'), subsolar: ANY('Any time'), parallels: ANY('Any time'),
};

export function merge(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
/** Times layer `id` has data for; null = not tied to time, or not known (yet). Never later than now, except predictions. */
export function rangesOf(id: string, remote: Remote | null, now: number): Range[] | null {
  const d = DATES[id];
  if (!d || d.fixed || d.any) return null;
  if (GIBS_DATED[id]) {
    const all = gibsSources(id).flatMap(([layer]) => remote?.gibs[layer] ?? []);
    return all.length ? merge(all) : null;
  }
  const r: Range[] = [];
  if (d.archive) r.push(...(remote?.archive[d.archive] ?? []).map(([a, b]): Range => [a, Math.min(b, now)]).filter(([a, b]) => b > a));
  if (d.last != null) r.push([now - d.last, now]);
  if (d.from != null) r.push([d.from, d.to ?? now - (d.lag ?? 0)]);
  return r.length ? merge(r) : null;
}
/** The end counts as covered: "now" is the end of every live range. */
export const covers = (ranges: Range[], t: number) => ranges.some(([a, b]) => t >= a && t <= b);

const dayOf = (t: number) => Math.floor(t / DAY) * DAY;
/**
 * The day of satellite imagery to show. A chosen time gets exactly its own day or nothing. Live gets the
 * newest day there is, but not today's: daily mosaics are still filling in.
 */
export function imageryDay(ranges: Range[], time: number | null, now: number, id = ''): number | null {
  if (time != null) { const d = dayOf(time); return ranges.some(([a, b]) => d >= a && d < b) ? d : null; }
  const cap = dayOf(now) - (DATES[id]?.wait ?? 0); // days before this one
  for (let i = ranges.length - 1; i >= 0; i--) if (ranges[i][0] < cap) return dayOf(Math.min(ranges[i][1], cap) - 1);
  return null;
}
/** The GIBS product that has `day` for a layer: its own, or the first stand-in satellite that does. */
export const imagerySource = (id: string, remote: Remote | null, day: number | null) =>
  gibsSources(id).find(([layer]) => day != null && (remote?.gibs[layer] ?? []).some(([a, b]) => day >= a && day < b)) ?? gibsSources(id)[0];
export const imageryIso = (day: number, step?: string) => (step === 'month' ? `${new Date(day).toISOString().slice(0, 7)}-01` : new Date(day).toISOString().slice(0, 10));

/**
 * Where to go for data: the last moment at or before `t` that has some, else the first after it.
 * The clock moves in whole hours, so this returns one inside the range; whole days return their midday.
 */
export function nearestTime(ranges: Range[], t: number, daily: boolean, settle = 0): number | null {
  const inside = ([a, b]: Range, limit: number, forward: boolean) => {
    if (daily) return forward ? dayOf(a) + DAY / 2 : dayOf(Math.min(b - 1, limit)) + DAY / 2;
    const h = forward ? Math.ceil(Math.max(a, Math.min(a + settle, b - H)) / H) * H : Math.floor(Math.min(b - 1, limit) / H) * H;
    return h >= a && h < b ? h : null;
  };
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (ranges[i][0] > t) continue;
    const h = inside(ranges[i], t, false);
    if (h != null) return h;
  }
  for (const r of ranges) if (r[0] > t) { const h = inside(r, t, true); if (h != null) return h; }
  return null;
}

/** The moment the data on screen is from; null = not tied to time, or nothing shown. */
export function shownTime(id: string, ranges: Range[] | null, time: number | null, now: number, data?: unknown): number | null {
  const d = DATES[id], t = time ?? now;
  if (!d || d.fixed || d.any) return null;
  if (data != null && d.dataTime) { const s = d.dataTime(data, t); if (s != null) return s; }
  if (!ranges) return null;
  if (GIBS_DATED[id]) return imageryDay(ranges, time, now, id);
  if (covers(ranges, t)) return t;
  // The source runs behind: it shows its newest.
  const end = ranges[ranges.length - 1][1];
  return d.lag && t > end ? end : null;
}

export function dateText(t: number, step: Dates['step'] = 'time') {
  const s = new Date(t).toLocaleDateString('en-GB', { day: step === 'month' ? undefined : 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return step === 'time' ? `${s}, ${new Date(t).toISOString().slice(11, 16)}` : s;
}
export function ageText(ms: number) {
  const days = Math.round(ms / DAY);
  return days < 1 ? `${Math.max(1, Math.round(ms / H))} h` : days < 60 ? `${days} day${days === 1 ? '' : 's'}` : days < 730 ? `${Math.round(days / 30.4)} months` : `${Math.round(days / 365.25)} years`;
}
/** "24 Feb 2000 to 2 Dec 2026", noting gaps; for the layer details and the Data dates view. */
export function rangeText(id: string, ranges: Range[] | null, now: number) {
  const d = DATES[id];
  if (!d) return '';
  if (d.fixed || d.any) return d.fixed ? `${d.fixed} (same at any time)` : d.any!;
  if (!ranges?.length) return '';
  const whole = d.step === 'day' || d.step === 'month';
  const a = ranges[0][0], b = ranges[ranges.length - 1][1];
  const step = d.step ?? (now - a > 10 * DAY ? 'day' : 'time');
  const end = !whole && Math.abs(b - now) < MIN ? 'now' : dateText(GIBS_DATED[id] ? b - 1 : b, step);
  if (a >= now - MIN) return 'Only live';
  return `${dateText(a, step)} to ${end}${ranges.length > 1 ? `, with ${ranges.length - 1} gap${ranges.length === 2 ? '' : 's'}` : ''}`;
}

export interface DateInfo {
  ranges: Range[] | null;
  shown: number | null;
  /** 'current': from the selected time; 'old': shown, but from well before it; 'missing': nothing to show. */
  state: 'current' | 'old' | 'missing' | 'timeless';
  /** Time to go to for this layer's data, when it isn't current. */
  jump: number | null;
}
const OLD = 1.5 * DAY + 1; // yesterday's satellite day is as fresh as daily imagery gets
/** Everything the panel says about a layer's dates. `note` = the layer reported it has nothing to show. */
export function dateInfo(id: string, remote: Remote | null, time: number | null, now: number, data: unknown, note?: string | null): DateInfo {
  const d = DATES[id], ranges = rangesOf(id, remote, now), t = time ?? now;
  if (!d || d.fixed || d.any) return { ranges: null, shown: null, state: 'timeless', jump: null };
  const daily = d.step === 'day' || d.step === 'month';
  const shown = note ? null : shownTime(id, ranges, time, now, data);
  if (shown == null) {
    if (!ranges) return { ranges, shown, state: note ? 'missing' : 'current', jump: null };
    // A live feed that is down can still offer what was recorded. A gap the ranges don't know about offers nothing.
    const from = !covers(ranges, t) || (daily && imageryDay(ranges, time, now, id) == null) ? ranges
      : time == null && d.archive && note !== 'needs API key' ? remote?.archive[d.archive] ?? [] : [];
    return { ranges, shown, state: 'missing', jump: nearestTime(from, t, daily, d.settle) };
  }
  // Whole days and months are as old as their end.
  const end = !daily ? shown : d.step === 'month' ? Date.UTC(new Date(shown).getUTCFullYear(), new Date(shown).getUTCMonth() + 1, 1) : dayOf(shown) + DAY;
  if (t - end < OLD - DAY / 2) return { ranges, shown, state: 'current', jump: null };
  return { ranges, shown, state: 'old', jump: ranges ? nearestTime(ranges, shown, daily) : null };
}
