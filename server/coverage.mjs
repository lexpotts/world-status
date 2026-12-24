// Which times each source has data for (no network, no state). Ranges are [from, to) in ms, sorted
// and merged. The relay (index.mjs) fetches and caches; tests feed these directly.
import { FEED_REACH } from './feeds.mjs';

const MIN = 60_000, H = 3600_000, DAY = 24 * H;

export const gibsDomainUrl = (layer, level) =>
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/${layer}/default/GoogleMapsCompatible_Level${level}/all/all.xml`;

export function mergeRanges(ranges) {
  const out = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
/** GIBS "start/end/period" list → ranges. Daily and monthly products; months are kept whole. */
export function parseGibsDomain(xml) {
  const list = /<Domain>([^<]*)<\/Domain>/.exec(xml)?.[1] ?? '';
  const ranges = [];
  for (const part of list.split(',')) {
    const [a, b = a, period = 'P1D'] = part.trim().split('/');
    const from = new Date(a), to = new Date(b);
    if (!a || Number.isNaN(+from) || Number.isNaN(+to)) continue;
    if (period === 'P1M') ranges.push([Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1), Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 1)]);
    else ranges.push([+from, +to + DAY]);
  }
  return mergeRanges(ranges);
}

/** How far before and after a saved snapshot the relay will still serve it (see *At() in index.mjs). */
export const ARCHIVE_REACH = {
  aircraft: [40 * MIN, 40 * MIN], ships: [25 * MIN, 25 * MIN], aurora: [45 * MIN, 45 * MIN],
  'gfs:surface': [90 * MIN, 90 * MIN], 'gfs:850': [90 * MIN, 90 * MIN], 'gfs:250': [90 * MIN, 90 * MIN],
  'gfs:t2m': [90 * MIN, 90 * MIN], 'gfs:ozone': [90 * MIN, 90 * MIN],
  'tle:stations': [DAY, 2 * DAY], 'tle:visual': [DAY, 2 * DAY], 'tle:gps-ops': [DAY, 2 * DAY],
  'fires:viirs': [0, DAY], 'whales:acartia': [0, DAY],
  'swpc:kp': [0, 3 * H], 'swpc:wind': [0, H],
  ...FEED_REACH,
};
/** Saved times → ranges a request can be answered in. */
export const archiveRanges = (times, [before, after]) => mergeRanges(times.map((t) => [t - before, t + after]));
