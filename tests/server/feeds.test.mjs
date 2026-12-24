import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFeeds, csvLine, FEED_REACH, FEED_RETENTION, FEEDS, normalizeRows, parseAdsb, parseAir, parseAlerts, parseAmtraker, parseFinnishShips, parseFireballs, parseGdacs, parseLaunches, parseMetars, parseOsmc, parseRivers, parseFlightLimits, parseRadio, parseGermanDose, parseFinnishDose, parseTide, parseSigmets, calm, parseHistory, parseTsunami, parseVolcanoAlerts, parseWaves, parseSondes, ringCenter } from '../../server/feeds.mjs';
import { Store } from '../../server/store.mjs';

const NOW = Date.parse('2026-12-24T06:00:00Z'), H = 3600_000;

describe('one shape for every row', () => {
  test('drops what cannot be placed, wraps longitudes, empties blanks', () => {
    const rows = normalizeRows([
      { id: 'a', lon: 190, lat: 10, t: NOW, name: '  A ', x: null, y: '', z: NaN, ok: 0 },
      { id: 'b', lon: null, lat: 10 }, { id: 'c', lon: 5, lat: 95 }, { id: '', lon: 5, lat: 5 }, { id: 'null-island', lon: 0, lat: 0 }, null,
      { id: 'future', lon: 1, lat: 1, t: NOW + 5 * H }, { id: 'plan', lon: 1, lat: 1, t: NOW + 5 * H, planned: true },
    ], NOW);
    expect(rows.map((r) => r.id)).toEqual(['a', 'plan']);
    expect(rows[0]).toEqual({ id: 'a', lon: -170, lat: 10, t: NOW, name: 'A', ok: 0 });
  });
  test('keeps the newest of two rows with one id', () => {
    expect(normalizeRows([{ id: 1, lon: 1, lat: 1, t: NOW }, { id: 1, lon: 2, lat: 2, t: NOW - H }], NOW)).toMatchObject([{ id: '1', lon: 1, name: '1' }]);
  });
  test('areas across ±180° have their middle on them', () => {
    expect(ringCenter([[170, 0], [190, 0], [190, 10], [170, 10]])).toEqual([-180, 5]);
    expect(ringCenter([[175, 0], [-175, 0], [-175, 4], [175, 4]])[0]).toBe(-180);
  });
  test('buoys: only those measuring waves, MM is missing', () => {
    const rows = parseWaves('#STN LAT LON YYYY MM DD hh mm WDIR WSPD GST WVHT DPD APD MWD PRES PTDY ATMP WTMP DEWP VIS TIDE\n#text deg deg yr mo day hr mn degT m/s m/s m sec sec degT hPa hPa degC degC degC nmi ft\n46001 56.3 -148.0 2026 12 24 07 50 MM 9.0 MM 5.5 11 MM 200 990 MM 3.1 6.0 MM MM MM\n14049 -12.0 65.0 2026 12 24 07 00 MM MM MM MM MM MM MM MM MM MM 29.8 MM MM MM\n');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: '46001', lon: -148, waveM: 5.5, periodS: 11, from: 200, windMs: 9, windFrom: null, seaC: 6, t: Date.UTC(2026, 11, 24, 7, 50) });
    expect(() => parseWaves('<html>down</html>')).toThrow();
  });
  test('tide gauges: height against a usual high tide, direction, flood level', () => {
    const s = { id: '8518750', lon: -74.01, lat: 40.7, name: 'The Battery', state: 'NY', high: 2.543, flood: { minor: 3.197, moderate: 3.578, major: null } };
    const at = (...v) => ({ data: v.map((x, i) => ({ t: `2026-12-24 05:${String(i * 30).padStart(2, '0')}`, v: x })) });
    expect(parseTide(s, at('3.000', '3.100'), NOW)).toMatchObject({ aboveM: 0.56, rate: 0.2, flood: undefined, toFloodM: 0.1, t: Date.parse('2026-12-24T05:30Z') });
    expect(parseTide(s, at('3.700', '3.600'), NOW)).toMatchObject({ flood: 'moderate', rate: -0.2, toFloodM: null });
    expect(parseTide(s, at('3.1', ''), NOW)).toMatchObject({ rate: null, aboveM: 0.56 });
    expect(parseTide(s, { error: { message: 'No data was found.' } }, NOW)).toBeNull(); expect(parseTide(s, at('3'), NOW + 9 * H)).toBeNull();
    expect(parseTide({ ...s, flood: {} }, at('9', '9'), NOW)).toMatchObject({ flood: undefined, toFloodM: null });
  });
  test('flight restrictions: place, kind and days out of the title; every shape its own row', () => {
    const sq = [[-81, 28], [-80, 28], [-80, 29], [-81, 29], [-81, 28]], f = (p, geometry = { type: 'Polygon', coordinates: [sq] }) => ({ geometry, properties: { NOTAM_KEY: '6/5048-1-FDC-F', LEGAL: 'SECURITY', LAST_MODIFICATION_DATETIME: '202612240225', ...p } });
    const one = (title) => parseFlightLimits({ features: [f({ TITLE: title })] })[0];
    expect(one('Libby AAF, AZ, Sunday, December 27, 2026 through Thursday, December 31, 2026 Local')).toMatchObject({ id: '6/5048-1-FDC-F', notam: '6/5048', lon: -80.5, lat: 28.5, name: 'Libby AAF, AZ', kind: 'security', from: Date.UTC(2026, 11, 27), lastDay: Date.UTC(2026, 11, 31), t: Date.UTC(2026, 11, 24, 2, 25) });
    expect(one('South Padre Island, TX, Tuesday, May 6, 2025 Local')).toMatchObject({ name: 'South Padre Island, TX', from: Date.UTC(2025, 4, 6), lastDay: null });
    expect(one('Key West, FL')).toMatchObject({ name: 'Key West, FL', from: null, lastDay: null });
    expect(parseFlightLimits({ features: [f({}, { type: 'MultiPolygon', coordinates: [[sq], [sq]] }), f({}, null), f({ NOTAM_KEY: null })] }).map((r) => r.id)).toEqual(['6/5048-1-FDC-F', '6/5048-1-FDC-F:1']);
    expect(parseFlightLimits({})).toEqual([]);
  });
  test('radio: one row per place; only https streams a browser can play; country middles are marked', () => {
    const s = (o) => ({ name: 'One', url_resolved: 'https://a.example/1', geo_lat: 52.521, geo_long: 13.404, hls: 0, codec: 'MP3', state: 'Berlin', countrycode: 'DE', tags: 'news,jazz', language: 'german', bitrate: 128, ...o });
    const rows = parseRadio([s(), s({ name: 'Two', url_resolved: 'https://a.example/2', geo_lat: 52.5199 }), s({ name: 'Copy' }), s({ url_resolved: 'http://a.example/3' }), s({ url_resolved: 'https://a.example/4', hls: 1 }), s({ url_resolved: 'https://a.example/5', codec: 'UNKNOWN' }), s({ url_resolved: 'https://a.example/6', geo_lat: null })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: '52.52,13.40', n: 2, name: 'One', country: 'DE', region: 'Berlin', vague: undefined }); expect(rows[0].stations.map((x) => x.name)).toEqual(['One', 'Two']);
    const many = parseRadio(Array.from({ length: 50 }, (_, i) => s({ url_resolved: `https://a.example/m${i}`, state: '' })))[0];
    expect(many).toMatchObject({ n: 50, vague: true }); expect(many.stations).toHaveLength(40);
  });
  test('radiation: German stations in service with a value; Finnish lists matched by place', () => {
    const de = (o) => ({ geometry: { coordinates: [11.36, 53.13] }, properties: { id: 'DEZ2312', name: 'Polz', site_status: 1, end_measure: '2026-12-24T05:00:00Z', value: 0.072, value_cosmic: 0.042, ...o } });
    expect(parseGermanDose({ features: [de(), de({ value: null }), de({ site_status: 2 })] })).toEqual([{ id: 'de-DEZ2312', lon: 11.36, lat: 53.13, t: NOW - H, name: 'Polz', country: 'Germany', usv: 0.072, skyUsv: 0.042 }]);
    const fi = (values) => `<gml:Point gml:id="point-1" x="y">\n<gml:name>Espoo</gml:name>\n<gml:pos>60.20780 24.74090 </gml:pos></gml:Point><gml:Point gml:id="point-2"><gml:name>Kerava</gml:name><gml:pos>60.40690 25.11210 </gml:pos></gml:Point>
      <gmlcov:positions>\n 60.40690 25.11210  1798121400\n 60.20780 24.74090  1798121400\n </gmlcov:positions><gml:doubleOrNilReasonTupleList>\n ${values} \n</gml:doubleOrNilReasonTupleList><swe:field name="DR_PT10M_avg"/><swe:field name="DRS1_PT10M_avg"/>`;
    expect(parseFinnishDose(fi('0.107 0.008\n NaN 0.015'))).toEqual([{ id: 'fi-2', lon: 25.1121, lat: 60.4069, t: 1798121400000, name: 'Kerava', country: 'Finland', usv: 0.107 }]);
    expect(() => parseFinnishDose(fi('0.107 0.008'))).toThrow(); expect(() => parseFinnishDose('<ExceptionReport/>')).toThrow();
  });
  test('tsunami bulletins: level, place, magnitude, and only links to tsunami.gov', () => {
    const xml = (o = {}) => `<feed><author><name>NWS PACIFIC TSUNAMI WARNING CENTER HONOLULU HI</name></author><entry><title>ABOUT 16 MILES EAST OF GUGUAN</title><updated>2026-12-18T22:42:32Z</updated><geo:lat>17.34</geo:lat><geo:long>146.1</geo:long><summary><div><strong>Category:</strong> ${o.cat ?? 'Information'}<br/><strong>Preliminary Magnitude: </strong>5.6(Mwp)<br/><b>Note:</b> <br/><strong>Definition: </strong><a href="${o.url ?? 'https://www.tsunami.gov/events/PHEB/2026/12/18/26352050/1/WEGM42/WEGM42.txt'}">x</a></div></summary><id>u1</id></entry></feed>`;
    expect(parseTsunami(xml())).toEqual([{ id: 'PHEB/2026/12/18/26352050', lon: 146.1, lat: 17.34, t: Date.parse('2026-12-18T22:42:32Z'), name: 'About 16 Miles East of Guguan', level: 'information', mag: 5.6, note: null, center: 'Pacific Tsunami Warning Center', link: 'https://www.tsunami.gov/events/PHEB/2026/12/18/26352050/1/WEGM42/WEGM42.txt' }]);
    expect(parseTsunami(xml({ cat: 'Warning', url: 'https://evil.example/x.txt' }))[0]).toMatchObject({ level: 'warning', link: null, id: 'u1' });
    expect(parseTsunami('<feed></feed>')).toEqual([]);
  });
  test('historic events: dates before the year 0, only as exact as they are known', () => {
    const [a, b, c] = parseHistory([{ id: 3, year: -1610, eventValidity: 4, causeCode: 6, locationName: 'THERA ISLAND (SANTORINI)', country: 'GREECE', latitude: 36.4, longitude: 25.4, maxWaterHeight: 90 }, { id: 4, year: 79, month: 8, eventValidity: 3, latitude: 1, longitude: 2 }, { id: 5, year: 1556, month: 1, day: 23, deathsTotal: 830000, eqMagnitude: 8, latitude: 1, longitude: 2 }]);
    expect(a).toMatchObject({ id: '3', part: 'year', name: 'Thera Island (Santorini)', cause: 'volcano', waterM: 90, sure: true });
    expect(new Date(a.t).getUTCFullYear()).toBe(-1610); expect(new Date(b.t).getUTCFullYear()).toBe(79); expect(b.part).toBe('month'); expect(b.sure).toBeUndefined();
    expect(c).toMatchObject({ part: 'day', deaths: 830000, mag: 8 });
    expect(calm('SOUTH OF JAVA')).toBe('South of Java'); expect(calm('Already fine')).toBe('Already fine');
  });
  test('volcano alerts get their place from the list of volcanoes', () => {
    const rows = parseVolcanoAlerts([{ vnum: '1', volcano_name: 'Great Sitkin', sent_utc: '2026-12-18 20:19:40', color_code: 'ORANGE', alert_level: 'WATCH', notice_url: 'javascript:alert(1)' }], [{ vnum: '1', latitude: 52, longitude: -176 }]);
    expect(rows[0]).toMatchObject({ lon: -176, lat: 52, color: 'orange', level: 'watch', link: null, t: Date.UTC(2026, 11, 18, 20, 19, 40) });
  });
  test('quoted CSV fields may hold commas', () => expect(csvLine('"RMK A, B",X,,"c ""q"""')).toEqual(['RMK A, B', 'X', '', 'c "q"']));
});

describe('parsers', () => {
  test('river gauges: names, UTC times, and gauges that cannot be right', () => {
    const g = (o) => ({ attributes: { gaugelid: 'ABAG1', status: 'minor', location: 'GA Highway 203', waterbody: 'Alabaha River', state: 'GA', obstime: '2026-12-24 05:30:00', units: 'ft', flood: '9', major: '14', observed: '9.19', latitude: 31.4, longitude: -82.3, ...o } });
    const [a, b, c] = parseRivers({ features: [g({}), g({ observed: '43.63', status: 'major' }), g({ waterbody: 'N/A', flood: '-9999', major: '0' })] });
    expect(a).toMatchObject({ id: 'ABAG1', name: 'Alabaha River at GA Highway 203', t: Date.parse('2026-12-24T05:30Z'), level: 9.19, flood: 9, major: 14, status: 'minor' });
    expect(a.doubt).toBeUndefined(); expect(b.doubt).toBe(true); expect(c).toMatchObject({ name: 'GA Highway 203', flood: null, major: null });
  });
  test('air sensors: one row a place, indoor and stuck ones dropped, a lone wild reading doubted', () => {
    const s = (id, pm, o = {}) => ({ timestamp: '2026-12-24 07:13:18', location: { id, latitude: '48.1', longitude: '9.1', country: 'DE', indoor: 0, ...o }, sensordatavalues: [{ value_type: 'P1', value: '99' }, { value_type: 'P2', value: String(pm) }] });
    const rows = parseAir([s(1, 4), s(1, 8), s(1, 5), s(2, 6), s(3, 7), s(4, 5, { indoor: 1 }), s(5, 999.9), s(6, 0), s(7, 3), s(8, 9), s(9, 600), s(10, 300, { longitude: '80' })]);
    expect(rows.map((r) => r.id)).toEqual(['s1', 's2', 's3', 's7', 's8', 's9', 's10']);
    expect(rows[0]).toMatchObject({ lon: 9.1, lat: 48.1, pm25: 5, t: Date.parse('2026-12-24T07:13:18Z') });
    expect(rows.filter((r) => r.doubt).map((r) => r.id)).toEqual(['s9']); // alone in India, 300 could be real
  });
  test('aircraft: feet to meters, age of the position, ground', () => {
    const [a, b] = parseAdsb({ now: NOW, ac: [{ hex: 'ae1fde', flight: 'LUNAR07 ', r: '11-72207', t: 'EC45', alt_baro: 5800, gs: 71.5, track: 263, lat: 32, lon: -116, seen_pos: 2 }, { hex: 'b', alt_baro: 'ground', lat: 1, lon: 1 }] });
    expect(a).toMatchObject({ name: 'LUNAR07', altM: 1768, t: NOW - 2000, reg: '11-72207' });
    expect(b).toMatchObject({ ground: true, altM: null, name: 'b' });
  });
  test('trains: mph to km/h; finished trips are left out', () => {
    const t = { trainID: '1-23', trainNumRaw: '1', routeName: 'Sunset Limited', lat: 29, lon: -98, velocity: 50, heading: 'SW', lastValTS: '2026-12-24T00:10:39-06:00', provider: 'Amtrak' };
    expect(parseAmtraker({ 1: [t, { ...t, trainState: 'Completed' }] })).toMatchObject([{ name: 'Sunset Limited 1', kmh: 80, track: 225, t: Date.parse('2026-12-24T06:10:39Z') }]);
  });
  test('weather stations: columns by name, pressure from the altimeter when that is all there is', () => {
    const csv = 'No errors\n5 results\nraw_text,station_id,observation_time,latitude,longitude,temp_c,wind_speed_kt,altim_in_hg,sea_level_pressure_mb,wx_string,flight_category\n"METAR KGNG, X",KGNG,2026-12-24T05:55:00.000Z,42.9,-114.7,-5,5,30.00,,-SN,null\n';
    const [r] = normalizeRows(parseMetars(csv), NOW);
    expect(r).toMatchObject({ id: 'KGNG', tempC: -5, kn: 5, hPa: 1015.9, wx: '-SN' });
    expect(r).not.toHaveProperty('cat');
    expect(() => parseMetars('<html>')).toThrow();
  });
  test('ocean platforms are sorted into kinds; missing readings stay missing, not zero', () => {
    const rows = parseOsmc('78,DRIFTING BUOYS (GENERIC),UNKNOWN,2026-12-24T04:00:00Z,-46.8,-5.6,5.13,\nX1,PROFILING FLOATS AND GLIDERS (GENERIC),FRANCE,2026-12-24T04:00:00Z,1,2,,\nT,TIDE GAUGE STATIONS (GENERIC),PERU,2026-12-24T04:00:00Z,1,2,,1003\n');
    expect(rows.map((r) => r.kind)).toEqual(['drifter', 'float', 'coast']);
    expect(rows[0]).toMatchObject({ sstC: 5.13, hPa: null, country: null });
  });
  test('flight hazards: one row per area, also when a warning has several', () => {
    const s = { icaoId: 'A', firId: 'F', firName: 'F FIR', seriesId: '1', validTimeFrom: NOW / 1000, validTimeTo: NOW / 1000 + 14400, hazard: 'TS', qualifier: 'EMBD', base: null, top: 38000 };
    const sq = (x) => [{ lon: x, lat: 0 }, { lon: x + 2, lat: 0 }, { lon: x + 2, lat: 2 }, { lon: x, lat: 2 }];
    const rows = normalizeRows(parseSigmets([{ ...s, coords: sq(10) }, { ...s, seriesId: '2', coords: [sq(20), sq(30)] }, { ...s, seriesId: '3', coords: [] }]), NOW);
    expect(rows.map((r) => r.lon)).toEqual([11, 21, 31]);
    expect(rows[0]).toMatchObject({ hazard: 'TS', topFt: 38000, until: NOW + 4 * H });
    expect(rows[0]).not.toHaveProperty('baseFt');
  });
  test('US alerts without a shape are skipped', () => {
    const p = { id: 'x', event: 'Flood Warning', severity: 'Severe', sent: '2026-12-24T00:00:00-05:00', expires: '2026-12-24T09:00:00-05:00' };
    expect(parseAlerts({ features: [{ geometry: null, properties: p }, { geometry: { type: 'Polygon', coordinates: [[[1, 1], [3, 1], [3, 3], [1, 1]]] }, properties: p }] })).toMatchObject([{ name: 'Flood Warning', lon: 2, lat: 2 }]);
  });
  test('disasters: times are UTC even though the source leaves the zone out', () => {
    expect(parseGdacs({ features: [{ geometry: { coordinates: [1, 2] }, properties: { eventtype: 'TC', eventid: 5, name: 'Cyclone', alertlevel: 'Orange', fromdate: '2026-12-21T00:00:00', todate: '2026-12-22T00:00:00', url: {} } }] }))
      .toMatchObject([{ id: 'TC5', kind: 'cyclone', level: 'orange', t: Date.parse('2026-12-21T00:00:00Z') }]);
  });
  test('fireballs: hemispheres become signs', () => {
    expect(parseFireballs({ fields: ['date', 'energy', 'impact-e', 'lat', 'lat-dir', 'lon', 'lon-dir', 'alt', 'vel'], data: [['2026-10-04 03:14:45', '5.4', '0.18', '41.8', 'S', '173.1', 'W', '26.9', null]] }))
      .toMatchObject([{ lat: -41.8, lon: -173.1, kt: 0.18, kms: null, t: Date.parse('2026-10-04T03:14:45Z') }]);
  });
  test('launches: a time that is only roughly known says so', () => {
    const l = { id: 'q', name: 'R', net: '2026-12-25T00:00:00Z', status: { abbrev: 'TBD' }, pad: { latitude: 1, longitude: 2, name: 'P', location: { name: 'S' } } };
    const [a, b] = parseLaunches({ results: [{ ...l, net_precision: { abbrev: 'DAY', name: 'Day' } }, { ...l, net_precision: { abbrev: 'MIN' } }] });
    expect(a.exact).toBeUndefined(); expect(b.exact).toBe(true);
  });
  test('balloons: the last frame counts', () => {
    const f = (datetime, alt) => ({ serial: 'S1', lat: 1, lon: 2, alt, datetime, vel_v: 4.44, type: 'RS41' });
    expect(parseSondes({ S1: { b: f('2026-12-24T05:00:10Z', 200.4), a: f('2026-12-24T05:00:00Z', 100) } })).toMatchObject([{ altM: 200, climb: 4.4, name: 'RS41 S1' }]);
  });
  test('Finnish ships: "not available" codes are not speeds or headings', () => {
    const f = (p) => ({ mmsi: 230005750, geometry: { coordinates: [23, 59] }, properties: { sog: 102.3, cog: 360, heading: 511, timestampExternal: NOW, ...p } });
    expect(parseFinnishShips({ features: [f({}), f({ sog: 9, cog: 90 })] })).toEqual([[230005750, 23, 59, null, null, null, NOW], [230005750, 23, 59, 9, 90, 90, NOW]]);
  });
});

describe('serving and recording', () => {
  let store, asked, clock;
  const deps = () => ({
    get: async (u) => { asked.push(u); if (/alerts/.test(u)) throw new Error('down'); return { json: async () => ({ now: clock, ac: [{ hex: 'aa', lat: 1, lon: 2 }], features: [] }), text: async () => '' }; },
    gunzip: async () => 'raw_text,station_id\n', cached: async (_k, _ttl, f) => f(), store: () => store, notRecorded: () => ({ unavailable: 'no', rows: [] }),
  });
  beforeEach(() => { store = new Store(':memory:'); asked = []; clock = Date.now(); });
  test('one failing feed does not stop the others, and is reported', async () => {
    await expect(createFeeds(deps()).record()).rejects.toThrow(/alerts: down/);
    expect(store.latestTime('feed:military')).toBeGreaterThan(0);
    expect(store.latestTime('feed:alerts')).toBeNull();
  });
  test('a snapshot is only saved when one is due, and answers for its own time only', async () => {
    const f = createFeeds(deps());
    await f.record().catch(() => {});
    const n = asked.filter((u) => /adsb/.test(u)).length;
    await f.record().catch(() => {});
    expect(asked.filter((u) => /adsb/.test(u))).toHaveLength(n);
    expect((await f.at('military', Date.now())).rows).toHaveLength(1);
    expect((await f.at('military', Date.now() - 3 * H)).unavailable).toBeTruthy();
  });
  test('a half-empty answer does not lose air sensors, until their reading is an hour old', async () => {
    let on = [[1, 5], [2, 70], [3, 5]];
    const utc = (min) => new Date(Date.now() - min * 60_000).toISOString().slice(0, 19).replace('T', ' ');
    const f = createFeeds({ ...deps(), get: async () => ({ json: async () => on && on.map(([id, min]) => ({ timestamp: utc(min), location: { id, latitude: '48', longitude: '9', indoor: 0 }, sensordatavalues: [{ value_type: 'P2', value: String(min) }] })) }) });
    expect((await f.at('air', null)).rows.map((r) => r.id)).toEqual(['s1', 's2', 's3']);
    const broken = () => ({ ...deps(), get: async () => ({ json: async () => null }) });
    on = [[1, 0.5]];
    const later = (await f.at('air', null)).rows;
    expect(later.map((r) => r.id).sort()).toEqual(['s1', 's3']);
    expect(later.find((r) => r.id === 's1').pm25).toBe(0.5); // the newer reading wins
    on = null; // the source sends "null" while it rebuilds its file
    expect((await f.at('air', null)).rows).toHaveLength(2);
    store.put('feed:air', Date.now(), later); // ...and after a restart the archive stands in
    expect((await createFeeds(broken()).at('air', null)).rows).toHaveLength(2);
    store = new Store(':memory:');
    await expect(createFeeds(broken()).at('air', null)).rejects.toThrow(/no readings/);
    const hour = createFeeds({ ...deps(), get: async (u) => ({ json: async () => (/1h/.test(u) ? [{ timestamp: utc(20), location: { id: 9, latitude: '48', longitude: '9', indoor: 0 }, sensordatavalues: [{ value_type: 'P2', value: '7' }] }] : null) }) });
    expect((await hour.at('air', null)).rows.map((r) => r.id)).toEqual(['s9']); // the hourly averages stand in
  });
  test('every recorded feed has a limit on how long it is kept', () => {
    expect(Object.keys(FEED_REACH)).toEqual(Object.keys(FEED_RETENTION));
    for (const [id, f] of Object.entries(FEEDS)) { expect(f.ttl, id).toBeGreaterThanOrEqual(60_000); if (f.keep) expect(f.keep.days, id).toBeLessThan(400); }
  });
});

describe('ships in the relay', () => {
  let mod, relay, base; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-ships-')), real = globalThis.fetch;
  beforeAll(async () => {
    vi.stubEnv('WS_CACHE_DIR', dir); vi.stubEnv('AISSTREAM_KEY', '');
    vi.stubGlobal('fetch', async (u, i) => (String(u).startsWith('http://127.0.0.1') ? real(u, i) : new Response(JSON.stringify(/vessels/.test(u) ? [{ mmsi: 230000001, name: 'AURA', shipType: 60 }] : { features: [{ mmsi: 230000001, geometry: { coordinates: [23, 59] }, properties: { sog: 9, cog: 90, heading: 511, timestampExternal: Date.now() } }] }))));
    vi.resetModules();
    mod = await import('../../server/index.mjs');
    relay = mod.createRelay(); await new Promise((r) => relay.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${relay.address().port}`;
  });
  afterAll(() => { relay?.close(); mod?.closeStore(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ships = async () => (await real(`${base}/api/ships`)).json();
  test('come back after a restart, but not ones heard too long ago', async () => {
    const now = Date.now(), row = (id, t) => [id, 1, 2, 5, 90, 90, 'N', t, 70];
    mod.store().put('ships', now - 10 * 60_000, [row(1, now - 20 * 60_000), row(2, now - 3 * H)]);
    expect(mod.restoreShips(now)).toBe(1);
    expect((await ships()).rows.map((r) => r[0])).toEqual([1]);
  });
  test('Finnish positions join them with names, and a feed error never hides them', async () => {
    expect(await mod.addFinnishShips()).toBe(1);
    mod.aisState.error = 'aisstream went silent';
    const d = await ships();
    expect(d.error).toBeUndefined();
    expect(d.rows.find((r) => r[0] === 230000001).slice(1, 7)).toEqual([23, 59, 9, 90, 90, 'AURA']);
  });
});
