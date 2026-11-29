// The archive store: compression round-trips, time lookups, series de-duplication,
// retention by age and the tiered size cap (big data goes first, small data never).
import { afterEach, describe, expect, test } from 'vitest';
import { RETENTION, Store } from '../../server/store.mjs';

const DAY = 86400_000;
let st;
afterEach(() => { st?.close(); st = null; });
const mem = (opts) => (st = new Store(':memory:', opts));

describe('Store', () => {
  test('kv round-trips JSON values with their timestamp', () => {
    mem();
    st.kvSet('gvp', { volcanoes: [[1, 'Etna']] }, 123);
    expect(st.kvGet('gvp')).toEqual({ at: 123, value: { volcanoes: [[1, 'Etna']] } });
    expect(st.kvGet('missing')).toBeNull();
  });

  test('snapshots compress JSON and keep raw buffers (GRIB) untouched', () => {
    mem();
    const rows = Array.from({ length: 5000 }, (_, i) => ['abc123', 'UAL1', 'United States', 10 + i / 1e3, 50, 11000, false, 230, 90, 0, '1200']);
    const bytes = st.put('aircraft', 1000, rows);
    expect(bytes).toBeLessThan(JSON.stringify(rows).length / 5); // brotli on repetitive arrays
    expect(st.nearest('aircraft', 1000).value).toEqual(rows);
    const grib = Buffer.from('GRIB....packed');
    st.put('gfs:surface', 5000, grib);
    expect(Buffer.compare(st.nearest('gfs:surface', 5000).value, grib)).toBe(0);
  });

  test('nearest() looks both ways within the allowed gap; atOrBefore() only back', () => {
    mem();
    st.put('aurora', 1000, { n: 1 });
    st.put('aurora', 2000, { n: 2 });
    expect(st.nearest('aurora', 1600).value).toEqual({ n: 2 });
    expect(st.nearest('aurora', 1400).value).toEqual({ n: 1 });
    expect(st.nearest('aurora', 5000, 1000)).toBeNull();
    expect(st.atOrBefore('aurora', 1900).value).toEqual({ n: 1 });
    expect(st.atOrBefore('aurora', 999)).toBeNull();
  });

  test('series are de-duplicated by time and returned in order', () => {
    mem();
    st.putSeries('swpc:kp', [[300, 2], [100, 1], [200, 3]]);
    st.putSeries('swpc:kp', [[200, 4]]); // same timestamp: replaced, not duplicated
    expect(st.series('swpc:kp', 0, 1000)).toEqual([[100, 1], [200, 4], [300, 2]]);
    st.putSeries('swpc:wind', [[100, 400, 5.2]]);
    expect(st.series('swpc:wind', 0, 1000)).toEqual([[100, 400, 5.2]]);
  });

  test('retention drops data older than each source keeps; forever means forever', () => {
    mem();
    const now = 1000 * DAY;
    st.put('aircraft', now - 8 * DAY, [1]); // aircraft: 7 days
    st.put('aircraft', now - 1 * DAY, [2]);
    st.putSeries('swpc:kp', [[now - 900 * DAY, 3]]); // kept forever
    st.prune(now);
    expect(st.stats().snapshots.find((r) => r.source === 'aircraft').n).toBe(1);
    expect(st.series('swpc:kp', 0, now)).toHaveLength(1);
  });

  test('over the size cap: large tier trimmed first, then medium; small never', () => {
    mem({ maxBytes: 0 });
    // Incompressible blobs so sizes are predictable.
    const blob = () => Buffer.from(Array.from({ length: 2000 }, () => Math.floor(Math.random() * 256)));
    st.put('tle:visual', 1, blob()); // small
    st.put('fires:viirs', 2, blob()); // medium
    st.put('aircraft', 3, blob()); // large
    st.maxBytes = 4500; // room for two of the three
    st.prune(10);
    let sources = st.stats().snapshots.map((r) => r.source).sort();
    expect(sources).toEqual(['fires:viirs', 'tle:visual']);
    st.maxBytes = 2500;
    st.prune(10);
    sources = st.stats().snapshots.map((r) => r.source);
    expect(sources).toEqual(['tle:visual']);
    st.maxBytes = 0;
    st.prune(10);
    expect(st.stats().snapshots.map((r) => r.source)).toEqual(['tle:visual']); // small survives
  });

  test('every archived source has a tier, and big sources expire', () => {
    for (const [src, r] of Object.entries(RETENTION)) {
      expect(['small', 'medium', 'large'], src).toContain(r.tier);
      if (r.tier !== 'small') expect(Number.isFinite(r.days), src).toBe(true);
    }
    expect(RETENTION.aircraft.days).toBeLessThanOrEqual(14);
  });
});
