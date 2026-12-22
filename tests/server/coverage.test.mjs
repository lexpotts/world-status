import { expect, test } from 'vitest';
import { ARCHIVE_REACH, archiveRanges, parseGibsDomain } from '../../server/coverage.mjs';
import { Store, RETENTION } from '../../server/store.mjs';

const T = (s) => Date.parse(s);
const xml = (d) => `<Domains><DimensionDomain><Domain>${d}</Domain><Size>2</Size></DimensionDomain></Domains>`;

test('daily lists become ranges that include their last day; touching ones join', () => {
  expect(parseGibsDomain(xml('2000-02-24/2000-04-25/P1D,2000-04-26/2000-04-26/P1D,2026-01-01/2026-12-02/P1D')))
    .toEqual([[T('2000-02-24'), T('2000-04-27')], [T('2026-01-01'), T('2026-12-03')]]);
});
test('monthly lists cover whole months, including the odd mid-month entries NASA has for 2025', () => {
  expect(parseGibsDomain(xml('1980-01-01/2025-04-01/P1M,2025-04-08/2025-04-08/P1M,2025-05-31/2025-05-31/P1M,2025-06-01/2025-06-01/P1M,2025-07-01/2026-10-01/P1M')))
    .toEqual([[T('1980-01-01'), T('2026-11-01')]]);
});
test('an error page gives no ranges', () => {
  expect(parseGibsDomain('<html>503</html>')).toEqual([]);
  expect(parseGibsDomain(xml(''))).toEqual([]);
});
test('saved snapshots widen to the time they are served for', () => {
  const st = new Store(':memory:');
  const t = T('2026-12-01T12:00Z');
  st.put('aircraft', t, []); st.put('aircraft', t + 3600_000, []); st.put('aircraft', t + 86400_000, []);
  st.putSeries('swpc:wind', [[t, 400]]);
  expect(archiveRanges(st.times('aircraft'), ARCHIVE_REACH.aircraft)).toEqual([[t - 2400_000, t + 6000_000], [t + 86400_000 - 2400_000, t + 86400_000 + 2400_000]]);
  expect(st.times('swpc:wind')).toEqual([t]);
  expect(Object.keys(ARCHIVE_REACH).filter((s) => !RETENTION[s])).toEqual([]);
  st.close();
});
