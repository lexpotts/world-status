// Marine life parsing: tag tracks, sightings and whale reports.
import { describe, expect, test } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { animalGroup, byDay, dropImpossible, inatUrl, loadVultures, mergeReports, parseGulls, parseReports, parseSightings, parseTags, tagRanges, zipEntry } from '../../server/marine.mjs';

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

/** A minimal zip, sizes only in the central directory (as Java writes them). */
function zip(files) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(text), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data); dir.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}
describe('gull tracks', () => {
  const head = 'organismID\torganismName\teventType\teventDate\tdecimalLatitude\tdecimalLongitude\tscientificName';
  const row = (t, lat, lon, id = '7') => [id, 'Zoë', 'gps', t, lat, lon, 'Larus fuscus'].join('\t');
  const text = [head, row('2021-05-25T09:00:00Z', '', ''), row('2021-05-25T23:10:00Z', 51.6, 3.7), row('2021-05-25T18:00:00Z', 50, 3), row('2021-05-26T22:10:00Z', 51.7, 3.8), row('2021-05-26T01:00:00Z', 51, 3, '8')].join('\n');
  const want = [{ id: 'deltatrack:7', src: 'deltatrack', name: 'Lesser Black-backed Gull', called: 'Zoë', group: 'bird', t0: Date.parse('2021-05-25T23:10Z'), pts: [0, 3.7, 51.6, 23, 3.8, 51.7] }];
  test('keeps the last position of each day, read from the zip', async () => {
    expect(await parseGulls(zipEntry(zip({ 'meta.xml': '<x/>', 'occurrence.txt': text }), 'occurrence.txt'))).toEqual(want);
  });
  test('chunks may split lines and letters', async () => {
    expect(await parseGulls([...Buffer.from(text)].map((b) => Buffer.from([b])))).toEqual(want);
  });
  test('refuses what it does not understand', async () => {
    expect(() => zipEntry(Buffer.from('<html>503</html>'), 'x')).toThrow('not a zip');
    expect(() => zipEntry(zip({ a: 'x' }), 'b')).toThrow('not in the zip');
    await expect(parseGulls([Buffer.from('a\tb\n1\t2')])).rejects.toThrow('column');
  });
});

describe('vulture tracks', () => {
  test('one position per day, and only the pages needed', async () => {
    const urls = [], rec = (d, lat = 43) => ({ eventDate: d, decimalLatitude: lat, decimalLongitude: 20 });
    const animals = await loadVultures(async (url) => {
      urls.push(url);
      if (url.includes('facet=organismId')) return { facets: [{ counts: [{ name: 'gf5' }] }] };
      if (url.includes('facet=eventDate')) return { facets: [{ counts: ['2026-03-14', '2026-03-15', '2026-04-01'].map((name) => ({ name })) }] };
      if (url.includes('eventDate=2026-04')) return { endOfRecords: true, results: [rec('2026-04-01')] };
      return url.includes('offset=0') ? { endOfRecords: false, results: [rec('2026-03-14'), rec('2026-03-14', 44)] } : { endOfRecords: false, results: [rec('2026-03-15', 43.5)] };
    });
    expect(animals).toEqual([{ id: 'vultures:GF5', src: 'vultures', name: 'Griffon Vulture', called: 'GF5', dateOnly: true, group: 'bird', t0: Date.UTC(2026, 2, 14, 12), pts: [0, 20, 43, 24, 20, 43.5, 432, 20, 43] }]);
    expect(urls).toHaveLength(5);
  });
});

test('reporting times leave out long silences and lone positions', () => {
  const at = (t0, ...hours) => ({ t0, pts: hours.flatMap((h) => [h, 0, 0]) });
  expect(tagRanges([at(0, 0, 24, 24 * 20, 24 * 40, 24 * 41), at(12 * H, 0, 24)])).toEqual([[0, 36 * H], [24 * 40 * H, 24 * 41 * H]]);
  expect(tagRanges([])).toEqual([]);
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
