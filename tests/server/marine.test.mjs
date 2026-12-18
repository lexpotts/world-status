// Marine life parsing: tag tracks, sightings and whale reports.
import { describe, expect, test } from 'vitest';
import { animalGroup, byDay, dropImpossible, inatUrl, mergeReports, parseReports, parseSightings, parseTags } from '../../server/marine.mjs';

const H = 3600_000;

describe('tag tracks', () => {
  test('groups common names', () => {
    expect(['Whale Shark', 'Manta Ray', 'Blue Whale', 'Weddell Seal', 'Galapagos Sea Lion', 'Leatherback Sea Turtle', 'Laysan Albatross', 'Humboldt Squid', 'Ocean Sunfish'].map(animalGroup))
      .toEqual(['shark', 'shark', 'whale', 'seal', 'seal', 'turtle', 'bird', 'squid', 'fish']);
  });
  test('wraps longitude, keeps time order, drops drifting tags, blanks and single fixes', () => {
    const csv = [
      'Blue Whale,1,0,2005-01-02T00:00:00Z,182.0,10.5,1', 'Blue Whale,1,0,2005-01-01T00:00:00Z,179.5,10,1', 'Blue Whale,1,0,2005-01-03T00:00:00Z,,,B',
      'Blue Shark,2,1,2005-01-01T00:00:00Z,200,10,1', 'Blue Shark,2,1,2005-01-02T00:00:00Z,200,11,1', 'Fin Whale,3,0,2005-01-01T00:00:00Z,200,10,1', '',
    ].join('\n');
    expect(parseTags(csv)).toEqual([{ id: '1', name: 'Blue Whale', group: 'whale', t0: Date.UTC(2005, 0, 1), pts: [0, 179.5, 10, 24, -178, 10.5] }]);
  });
  test('drops a wild fix in the middle or at either end, and only that', () => {
    const good = [0, 1, 2, 3].map((i) => [i * 24 * H, i, 0]);
    const bad = (i) => good.map((p, k) => (k === i ? [p[0], 60, 40] : p));
    expect(dropImpossible(good, 15)).toEqual(good);
    for (const i of [0, 1, 2, 3]) expect(dropImpossible(bad(i), 15)).toEqual(good.filter((_, k) => k !== i));
  });
});

describe('sightings', () => {
  test('reads place, blur, death and date-only records', () => {
    const base = { id: 7, location: '-31.6,152.8', observed_on: '2026-12-10', quality_grade: 'research', taxon: { name: 'Orcinus orca', preferred_common_name: 'Orca' }, user: { login: 'x' } };
    const [a, b] = parseSightings([
      { ...base, time_observed_at: '2026-12-10T10:00:00+10:00', obscured: true, public_positional_accuracy: 29913, annotations: [{ controlled_attribute_id: 17, controlled_value_id: 19 }] },
      { ...base, time_observed_at: null }, { ...base, location: null },
    ]);
    expect(a).toEqual([7, 152.8, -31.6, Date.UTC(2026, 11, 10), 'Orca', 'Orcinus orca', 30, 'x', true, true, null]);
    expect([b[3], b[6], b[9]]).toEqual([Date.UTC(2026, 11, 10, 12), 0, false]);
  });
  test('pages backwards by id', () => {
    expect(inatUrl('sharks', '2026-01-01', '2026-01-15')).not.toContain('id_below');
    expect(inatUrl('sharks', '2026-01-01', '2026-01-15', 99)).toMatch(/taxon_id=551307.*id_below=99/);
  });
});

describe('whale reports', () => {
  const rec = (o) => ({ entry_id: 'a', created: '2026-12-12 16:15:00', latitude: 48.5, longitude: -123, type: 'Orca', no_sighted: 4, trusted: 1, data_source_comments: '[Orca Network] Orcas southbound (Jane Doe)', ...o });
  test('never keeps an observer name', () => {
    expect(parseReports([rec()])).toEqual([['a', -123, 48.5, Date.UTC(2026, 11, 12, 16, 15), 'Orca', 4, true, 'Orca Network', 'Orcas southbound']]);
    for (const c of ['J pod (Jane Doe) .', 'J pod (Jane Doe', 'J pod (seen) north (Jane Doe)']) expect(parseReports([rec({ data_source_comments: c })])[0][8]).not.toMatch(/Jane|[()]/);
  });
  test('skips records without a position', () => {
    expect(parseReports([rec({ latitude: null }), rec({ longitude: 999 }), rec({ created: null })])).toEqual([]);
    expect(parseReports({ error: 'x' })).toEqual([]);
  });
  test('merging keeps reports that upstream has dropped and takes corrections', () => {
    const r = (id, t, n) => [id, 0, 0, t, 'Orca', n, true, null, ''];
    expect(mergeReports([r('a', 1, 2), r('b', 2, 2)], [r('b', 2, 5), r('c', 3, 1)]).map((x) => [x[0], x[5]])).toEqual([['a', 2], ['b', 5], ['c', 1]]);
    expect([...byDay([r('a', 5, 1), r('b', 86400_000, 1)]).keys()]).toEqual([0, 86400_000]);
  });
});
