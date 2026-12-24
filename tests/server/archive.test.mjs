// Archive behaviour end to end through the relay: what gets recorded, and that past times are
// answered from the archive (without re-requesting upstreams) or with a clear "not recorded".
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const realFetch = globalThis.fetch;
const GRIB = fs.readFileSync(new URL('../fixtures/gfs-1p00-2026112912-f000-wind10m.grb2', import.meta.url));
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-archive-'));
let upstream = [];
const calls = [];
function fakeFetch(input, init) {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  calls.push(url);
  for (const [re, fn] of upstream) if (re.test(url)) return Promise.resolve(fn(url, init));
  return Promise.reject(new Error(`unexpected upstream request in test: ${url}`));
}
const json = (v) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });

let relay, base, mod;
beforeAll(async () => {
  vi.stubEnv('WS_CACHE_DIR', cacheDir);
  vi.stubEnv('OPENSKY_CLIENT_ID', '');
  vi.stubEnv('FIRMS_MAP_KEY', '');
  vi.stubGlobal('fetch', fakeFetch);
  mod = await import('../../server/index.mjs');
  relay = mod.createRelay();
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${relay.address().port}`;
});
afterAll(() => {
  relay?.close();
  mod?.closeStore();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(cacheDir, { recursive: true, force: true });
});
beforeEach(() => { upstream = []; calls.length = 0; mod.cache.clear(); });
const api = async (p) => (await realFetch(base + p)).json();
const iso = (t) => new Date(t).toISOString();

describe('aircraft', () => {
  const states = (t, n) => ({ time: t / 1000, states: Array.from({ length: n }, (_, i) => [`a0000${i}`, `CALL${i} `, 'Testland', 0, 0, 10.123456, 50.987654, 10000, false, 230.04, 91.6, 0, null, 10050, '1200', false, 0]) });

  test('a live fetch is archived once per hour, positions rounded', async () => {
    const t0 = Date.now() - 3 * 3600_000;
    upstream = [[/opensky/, () => json(states(t0, 3))]];
    await api('/api/aircraft');
    mod.cache.clear();
    upstream = [[/opensky/, () => json(states(t0 + 10 * 60_000, 3))]]; // 10 min later: skipped
    await api('/api/aircraft');
    expect(mod.store().stats().snapshots.find((r) => r.source === 'aircraft').n).toBe(1);
    const past = await api(`/api/aircraft?time=${iso(t0 + 5 * 60_000)}`);
    expect(past.recorded).toBe(true);
    expect(past.rows[0].slice(3, 5)).toEqual([10.123, 50.988]);
  });

  test('every fetched aircraft is added to the identity tables (callsign, country, first/last seen)', async () => {
    const known = await api('/api/aircraft-id?icao24=A00001'); // case-insensitive
    expect(known).toMatchObject({ icao24: 'a00001', callsign: 'CALL1', country: 'Testland' });
    expect(known.callsigns.map((c) => c.callsign)).toEqual(['CALL1']);
    expect(await api('/api/aircraft-id?icao24=ffffff')).toMatchObject({ unknown: true });
    expect((await realFetch(`${base}/api/aircraft-id?icao24=zz`)).status).toBe(400);
  });

  test('a time with nothing recorded is a "not recorded" note, and costs no OpenSky call', async () => {
    const past = await api(`/api/aircraft?time=${iso(Date.now() - 5 * 86400_000)}`);
    expect(past.short).toBe('not recorded');
    expect(past.unavailable).toMatch(/since/);
    expect(calls).toHaveLength(0);
  });
});

describe('fires', () => {
  const HEAD = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
  const day = (n) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const row = (d) => `1,2,300,0.4,0.4,${d},1200,N20,VIIRS,n,2.0NRT,290,5,D`;

  test('complete days from the 7-day file are archived; today and the partial oldest day are not', () => {
    const rows = mod.parseFiresCsv([HEAD, ...[0, 1, 2, 6, 7].map((n) => row(day(n)))].join('\n'));
    expect(mod.archiveFireDays(rows)).toBe(3); // days 1, 2 and 6
    expect(mod.archiveFireDays(rows)).toBe(0); // idempotent
  });

  test('an archived day is served without downloading and without a FIRMS key, even past 7 days', async () => {
    const t = Date.parse(day(20));
    mod.store().put('fires:viirs', t, [[2, 1, 5, 300, 'n', `${day(20)} 1200`, 'D']]);
    const r = await api(`/api/fires?date=${day(20)}`);
    expect(r.source).toBe('archive');
    expect(r.count).toBe(1);
    expect(calls).toHaveLength(0);
  });
});

describe('GFS', () => {
  test('recordGfs archives the newest published analysis per level', async () => {
    upstream = [[/nomads/, (u) => (u.includes('%2F12%2F') && u.includes('f000') ? new Response(GRIB) : new Response('no', { status: 404 }))]];
    const saved = await mod.recordGfs(['surface'], Date.parse('2026-11-29T19:00:00Z'));
    expect(saved).toBe(1);
    expect(mod.store().has('gfs:surface', Date.parse('2026-11-29T12:00:00Z'))).toBe(true);
  });

  test('a time near an archived run is answered from the archive, no NOMADS request', async () => {
    const r = await api('/api/wind?level=surface&time=2026-11-29T12:40:00Z');
    expect(r.archived).toBe(true);
    expect(r.u).toHaveLength(65160);
    expect(calls).toHaveLength(0);
  });

  test('older than NOAA keeps and not archived: a note, and no wasted NOMADS requests', async () => {
    const r = await api(`/api/wind?level=surface&time=${iso(Date.now() - 40 * 86400_000)}`);
    expect(r.short).toBe('not recorded');
    expect(calls).toHaveLength(0);
  });
});

describe('space weather', () => {
  test('live fetch archives the series; a month later it is still there', async () => {
    const t = Date.now() - 30 * 86400_000;
    const tag = (ms) => new Date(ms).toISOString().slice(0, 19);
    upstream = [
      [/noaa-planetary-k-index/, () => json([{ time_tag: tag(t), Kp: 5.33 }])],
      [/noaa-scales/, () => json({ 0: { R: { Scale: '0' }, S: { Scale: '0' }, G: { Scale: '1' } } })],
      [/rtsw_wind_1m/, () => json([{ time_tag: tag(t), active: true, proton_speed: 612, proton_density: 8 }])],
      [/rtsw_mag_1m/, () => json([{ time_tag: tag(t), active: true, bt: 12, bz_gsm: -9 }])],
      [/xrays-7-day/, () => json([{ time_tag: tag(t) + 'Z', energy: '0.1-0.8nm', flux: 2e-5 }])],
    ];
    await api('/api/spaceweather');
    calls.length = 0;
    const past = await api(`/api/spaceweather?time=${iso(t + 3600_000)}`);
    expect(past.archived).toBe(true);
    expect(past.kp[0][1]).toBe(5.33);
    expect(past.wind[0].slice(1)).toEqual([612, 8]);
    expect(past.mag[0].slice(1)).toEqual([12, -9]);
    expect(calls).toHaveLength(0);
  });
  test('three days ago gets that day’s wind, not today’s, even while NOAA still lists both', async () => {
    const now = Date.now(), t = now - 3 * 86400_000, tag = (ms) => new Date(ms).toISOString().slice(0, 19);
    mod.store().putSeries('swpc:wind', [[t - 600_000, 333, 4]]);
    upstream = [
      [/noaa-planetary-k-index/, () => json([{ time_tag: tag(t - 3600_000), Kp: 2 }, { time_tag: tag(now), Kp: 7 }])],
      [/noaa-scales/, () => json({ 0: { R: { Scale: '0' }, S: { Scale: '0' }, G: { Scale: '3' } } })],
      [/rtsw_wind_1m/, () => json([{ time_tag: tag(now), active: true, proton_speed: 800, proton_density: 9 }])],
      [/rtsw_mag_1m/, () => json([])], [/xrays-7-day/, () => json([])],
    ];
    const past = await api(`/api/spaceweather?time=${iso(t)}`);
    expect(past.wind.at(-1)[1]).toBe(333);
    expect(past.kp.at(-1)[1]).toBe(2);
  });
});

describe('satellites', () => {
  const TLE = 'ISS (ZARYA)\r\n1 25544U 98067A   26332.87866778  .00004847  00000+0  93977-4 0  9994\r\n2 25544  51.6327 216.3015 0004208 168.4547 191.6555 15.49830917541590\r\n';
  test('small groups get one archived TLE set per day, used for old dates', async () => {
    upstream = [[/celestrak/, () => new Response(TLE)]];
    await api('/api/satellites?group=stations');
    expect(mod.store().latestTime('tle:stations')).toBe(Math.floor(Date.now() / 86400_000) * 86400_000);
    // Pretend that set is from 60 days ago and ask for then.
    const old = Date.now() - 60 * 86400_000;
    mod.store().put('tle:stations', old, TLE);
    const r = await api(`/api/satellites?group=stations&time=${iso(old + 3600_000)}`);
    expect(r.archived).toBeTruthy();
    expect(r.sats[0][0]).toBe('ISS (ZARYA)');
  });

  test('large groups are not archived and say so for old dates', async () => {
    const r = await api(`/api/satellites?group=starlink&time=${iso(Date.now() - 60 * 86400_000)}`);
    expect(r.short).toBe('not recorded');
  });
});

describe('identity tables', () => {
  test('the old 5-minute blob of ship identities is imported once, then removed', async () => {
    mod.closeStore(); // fresh start against the same database file
    mod.store().kvSet('ais:vessels', { 636019999: { name: 'LEGACY SHIP', type: 80, updated: 1234 } });
    expect(mod.vessels().get(636019999)).toMatchObject({ name: 'LEGACY SHIP', type: 80 });
    expect(mod.store().kvGet('ais:vessels')).toBeNull();
    expect(mod.identities().counts().vessels).toBeGreaterThanOrEqual(1);
  });

  test('vessel details include recorded identity changes', async () => {
    const v = mod.vessels();
    v.merge(636019999, { name: 'RENAMED SHIP' });
    v.flush();
    const d = await api('/api/vessel?mmsi=636019999');
    expect(d.changes[0]).toMatchObject({ field: 'name', old: 'LEGACY SHIP', new: 'RENAMED SHIP' });
  });
});

describe('persistent cache', () => {
  test('small cached responses survive a relay restart (no re-request)', async () => {
    upstream = [[/volcano\.si\.edu/, () => json({ features: [] })]];
    await api('/api/volcanoes');
    expect(calls.length).toBe(2); // volcanoes + eruptions
    calls.length = 0;
    mod.cache.clear(); // restart: memory gone, SQLite kept
    await api('/api/volcanoes');
    expect(calls).toHaveLength(0);
  });
});

describe('marine life', () => {
  const D = 86400_000;
  const report = (id, t) => ({ entry_id: id, created: new Date(t).toISOString().slice(0, 19).replace('T', ' '), latitude: 48, longitude: -123, type: 'Orca', no_sighted: 3, trusted: 1, data_source_comments: '[Orca Network] north (Jane Doe)' });
  test('whale reports are merged per day and outlive the upstream week', async () => {
    const now = Math.floor(Date.now() / 1000) * 1000;
    upstream = [[/acartia/, () => json([report('old', now - 6 * D), report('new', now - 60_000)])]];
    expect((await api('/api/whale-reports')).rows).toHaveLength(2);
    mod.cache.clear();
    upstream = [[/acartia/, () => json([report('new2', now - 30_000)])]]; // upstream forgot the others
    await api('/api/whale-reports');
    const past = await api(`/api/whale-reports?time=${iso(now)}`);
    expect(past.rows.map((r) => r[0]).sort()).toEqual(['new', 'new2', 'old']);
    expect(JSON.stringify(past)).not.toContain('Jane');
    expect((await api(`/api/whale-reports?time=${iso(now - 60 * D)}`)).unavailable).toBeTruthy();
  });
  test('sightings page through results and stop at the selected time', async () => {
    mod.setInatGap(0);
    const t = Date.UTC(2026, 5, 15, 12);
    const obs = (id, at) => ({ id, location: '1,2', time_observed_at: iso(at), quality_grade: 'research', taxon: { name: 'x' } });
    upstream = [[/inaturalist/, (u) => json({ total_results: 201, results: u.includes('id_below=801') ? [obs(5, t + 3600_000)] : Array.from({ length: 200 }, (_, i) => obs(1000 - i, t - D)) })]];
    const d = await api(`/api/sightings?kind=sharks&time=${iso(t)}`);
    expect(calls).toHaveLength(2);
    expect([d.rows.length, d.truncated]).toEqual([200, false]); // the one after `t` is left out
    expect((await api('/api/sightings?kind=constructor')).error).toBeTruthy();
  });
  test('tag tracks are downloaded once, and a source that is down is reported, not retried at once', async () => {
    mod.setGbifGap(0);
    const topp = [/gtoppAT/, () => new Response('Blue Whale,1,0,2005-01-01T00:00:00Z,200,10,1\nBlue Whale,1,0,2005-01-02T00:00:00Z,201,10,1')];
    const down = [/ipt\.inbo/, () => new Response('busy', { status: 503 })];
    const vulture = [/api\.gbif/, (u) => json(u.includes('facet=organismId') ? { facets: [{ counts: [{ name: 'gf1' }] }] }
      : u.includes('facet=eventDate') ? { facets: [{ counts: [{ name: '2026-03-14' }, { name: '2026-03-15' }] }] }
        : { endOfRecords: true, results: ['2026-03-14', '2026-03-15'].map((eventDate) => ({ eventDate, decimalLatitude: 43, decimalLongitude: 20 })) })];
    upstream = [topp, down, vulture];
    expect((await api('/api/tags')).animals[0].name).toBe('Blue Whale'); // doesn't wait for the slow ones
    await vi.waitFor(async () => expect((await api('/api/tags')).missing).toEqual(['deltatrack']));
    expect(calls.filter((u) => /inbo/.test(u))).toHaveLength(1);
    mod.cache.clear(); // restart: memory gone, saved tracks kept
    calls.length = 0;
    expect((await api('/api/tags')).animals.map((a) => a.name)).toEqual(['Blue Whale', 'Griffon Vulture']);
    expect(calls).toHaveLength(0);
    upstream = [];
    const { archive } = await api('/api/coverage');
    expect(archive.tags).toEqual([[Date.UTC(2005, 0, 1), Date.UTC(2005, 0, 2)], [Date.UTC(2026, 2, 14, 12), Date.UTC(2026, 2, 15, 12)]]);
  });
});

describe('recorder', () => {
  test('jobs stay inside upstream budgets', () => {
    const job = (n) => mod.RECORDER_JOBS.find((j) => j.name === n);
    // Aircraft at most hourly: 24 of the 100 daily anonymous OpenSky calls.
    expect(job('aircraft').everyMs).toBeGreaterThanOrEqual(3600_000);
    // GFS no more than once per 3 h (NOMADS rate-limits per IP); TLEs no more than every 2 h (CelesTrak).
    expect(job('gfs').everyMs).toBeGreaterThanOrEqual(3 * 3600_000);
    expect(job('tle').everyMs).toBeGreaterThanOrEqual(2 * 3600_000);
  });

  test('/api/store reports what is archived', async () => {
    const s = await api('/api/store');
    expect(s.snapshots.map((r) => r.source)).toEqual(expect.arrayContaining(['aircraft', 'fires:viirs', 'gfs:surface']));
    expect(s.maxBytes).toBeGreaterThan(0);
  });
});
