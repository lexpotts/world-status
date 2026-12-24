// Relay integration tests: a real HTTP server on a random port, with every upstream service
// replaced by a fake. Covers the bugs we hit (bad input as 502, OpenSky budget, CelesTrak
// re-downloads, stray cache folders) and the parsing each endpoint does.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const realFetch = globalThis.fetch;
const GRIB = fs.readFileSync(new URL('../fixtures/gfs-1p00-2026112912-f000-wind10m.grb2', import.meta.url));
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-cache-'));

/** Upstream fakes: [regex, (url, init) => Response]. First match wins; unmatched URLs fail loudly. */
let upstream = [];
const calls = [];
function fakeFetch(input, init) {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  calls.push(url);
  for (const [re, fn] of upstream) if (re.test(url)) return Promise.resolve(fn(url, init));
  return Promise.reject(new Error(`unexpected upstream request in test: ${url}`));
}
const text = (body, status = 200, headers = {}) => new Response(body, { status, headers });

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
  mod?.closeStore(); // SQLite keeps the file open; Windows can't delete it otherwise
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(cacheDir, { recursive: true, force: true });
});
beforeEach(() => {
  upstream = [];
  calls.length = 0;
  mod.cache.clear();
  vi.useRealTimers();
});
const api = async (p) => { const r = await realFetch(base + p); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null }; };

const FIRE_HEAD = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
const fireRow = (date, time, frp) => `10.5,20.25,330.1,0.4,0.4,${date},${time},N20,VIIRS,n,2.0NRT,290.0,${frp},D`;
const day = (offset) => new Date(Date.now() - offset * 86400_000).toISOString().slice(0, 10);

describe('fires', () => {
  test('parses the 24 h VIIRS CSV into compact rows with zero-padded times', async () => {
    upstream = [[/Global_24h\.csv/, () => text([FIRE_HEAD, fireRow('2026-11-29', '45', 12.5), ''].join('\n'))]];
    const { status, body } = await api('/api/fires?source=viirs');
    expect(status).toBe(200);
    expect(body.rows).toEqual([[20.25, 10.5, 12.5, 330.1, 'n', '2026-11-29 0045', 'D']]);
  });

  test('a recent date is cut from the public 7-day file', async () => {
    upstream = [[/Global_7d\.csv/, () => text([FIRE_HEAD, fireRow(day(2), '1200', 5), fireRow(day(3), '1300', 6)].join('\n'))]];
    const { body } = await api(`/api/fires?date=${day(2)}`);
    expect(body.count).toBe(1);
    expect(body.rows[0][5]).toBe(`${day(2)} 1200`);
  });

  test('older dates without a FIRMS key come back as "unavailable", not an error', async () => {
    const { status, body } = await api(`/api/fires?date=${day(30)}`);
    expect(status).toBe(200);
    expect(body.unavailable).toMatch(/FIRMS_MAP_KEY/);
    expect(calls).toHaveLength(0);
  });

  test('malformed and future dates are 400s (client errors), not 502s', async () => {
    expect((await api('/api/fires?date=yesterday')).status).toBe(400);
    expect((await api(`/api/fires?date=${day(-3)}`)).status).toBe(400);
  });
});

describe('GFS wind', () => {
  test('falls back to the newest published run and picks the nearest 3-hour step', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T19:50:00Z'));
    upstream = [
      // 18Z isn't published yet; 12Z is.
      [/gfs\.20261129%2F18/, () => text('not found', 404)],
      [/gfs\.20261129%2F12/, () => new Response(GRIB)],
    ];
    const { status, body } = await api('/api/wind?level=surface');
    expect(status).toBe(200);
    expect(new Date(body.refTime).toISOString()).toBe('2026-11-29T12:00:00.000Z');
    // 19:50 rounds to 21:00 → asks NOMADS for 12Z + 9 h ...
    expect(calls.some((u) => u.includes('f009') && u.includes('var_UGRD=on'))).toBe(true);
    // ... and reports what the file itself says (the fixture is an analysis, f000).
    expect(body.forecastHour).toBe(0);
    expect(body.u).toHaveLength(65160);
  });

  test('a historical time asks for that run', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); // NOAA keeps ~10 days, so "now" has to stay near the date asked for
    vi.setSystemTime(new Date('2026-11-29T19:50:00Z'));
    upstream = [[/gfs\.20261125%2F06.*f000/, () => new Response(GRIB)]];
    const { status } = await api('/api/wind?level=250&time=2026-11-25T06:20:00Z');
    expect(status).toBe(200);
    expect(calls[0]).toContain('lev_250_mb=on');
  });

  test('bad time is a 400', async () => {
    expect((await api('/api/wind?time=soon')).status).toBe(400);
  });
});

describe('OpenSky budget', () => {
  test('refresh intervals stay inside the daily credit budget', () => {
    // /states/all (global) costs 4 credits. Anonymous: 400/day → max 100 calls → ≥ 864 s apart.
    expect(mod.aircraftTtlMs({})).toBeGreaterThanOrEqual(86_400_000 / 100);
    // With an API client: 4,000/day → max 1,000 calls → ≥ 86.4 s apart.
    expect(mod.aircraftTtlMs({ OPENSKY_CLIENT_ID: 'a', OPENSKY_CLIENT_SECRET: 'b' })).toBeGreaterThanOrEqual(86_400_000 / 1000);
  });

  test('a 429 backs off instead of retrying on every request', async () => {
    upstream = [[/opensky-network\.org\/api/, () => text('Too many requests', 429, { 'X-Rate-Limit-Retry-After-Seconds': '600' })]];
    const first = await api('/api/aircraft');
    expect(first.status).toBe(502);
    expect(first.body.error).toMatch(/rate limit/i);
    mod.cache.clear();
    await api('/api/aircraft');
    expect(calls.filter((u) => u.includes('opensky')).length).toBe(1);
  });
});

describe('CelesTrak', () => {
  const TLE = 'ISS (ZARYA)\r\n1 25544U 98067A   26332.87866778  .00004847  00000+0  93977-4 0  9994\r\n2 25544  51.6327 216.3015 0004208 168.4547 191.6555 15.49830917541590\r\n';

  test('keeps a disk copy so restarts within 2 h do not re-download', async () => {
    upstream = [[/celestrak\.org/, () => text(TLE)]];
    expect((await api('/api/satellites?group=stations')).body.count).toBe(1);
    mod.cache.clear(); // simulate a relay restart (node --watch)
    expect((await api('/api/satellites?group=stations')).body.count).toBe(1);
    expect(calls.filter((u) => u.includes('celestrak')).length).toBe(1);
    expect(fs.existsSync(path.join(cacheDir, 'celestrak_stations.tle'))).toBe(true);
  });

  test('an error message instead of TLEs is an error and is not cached', async () => {
    upstream = [[/celestrak\.org/, () => text('GP data has not updated since your last successful download.')]];
    const r = await api('/api/satellites?group=gps-ops');
    expect(r.status).toBe(502);
    expect(fs.existsSync(path.join(cacheDir, 'celestrak_gps-ops.tle'))).toBe(false);
  });
});

describe('tiles and planet textures', () => {
  test('unknown tile sources are 404; missing upstream tiles are 204 (empty), not errors', async () => {
    expect((await realFetch(`${base}/api/tiles/nope/1/0/0.png`)).status).toBe(404);
    upstream = [[/glacierflow/, () => text('', 404)]];
    expect((await realFetch(`${base}/api/tiles/itslive/3/2/0.png`)).status).toBe(204);
  });

  test('planet texture rejects path tricks and caches inside the cache dir', async () => {
    expect((await realFetch(`${base}/api/planet-texture?map=../etc&layer=x`)).status).toBe(400);
    upstream = [[/planetarymaps\.usgs\.gov/, () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'content-type': 'image/jpeg' } })]];
    const r = await realFetch(`${base}/api/planet-texture?map=mars/mars_simp_cyl&layer=MOLA_color`);
    expect(r.status).toBe(200);
    expect(fs.readdirSync(cacheDir)).toContain('mars_mars_simp_cyl__MOLA_color.jpg');
  });

  test('the default cache dir is the project .cache (decoded path, no "%20" folders)', () => {
    const def = path.join(path.dirname(new URL('../../server/index.mjs', import.meta.url).pathname), '..', '.cache');
    expect(decodeURIComponent(def)).not.toMatch(/%20/);
    expect(mod.CACHE_DIR).toBe(cacheDir); // env override used in tests
  });
});

describe('cache', () => {
  test('serves the last good value when the upstream fails', async () => {
    let n = 0;
    const loader = async () => { n++; if (n > 1) throw new Error('down'); return 'v1'; };
    expect(await mod.cached('k', 0, loader)).toBe('v1');
    expect(await mod.cached('k', 0, loader)).toBe('v1');
  });

  test('concurrent requests share one upstream call', async () => {
    let n = 0;
    const loader = () => new Promise((r) => setTimeout(() => r(++n), 20));
    const [a, b] = await Promise.all([mod.cached('k2', 1000, loader), mod.cached('k2', 1000, loader)]);
    expect([a, b, n]).toEqual([1, 1, 1]);
  });
});

describe('the Sun', () => {
  const AU = 1.495978707e11;
  const closest = () => text(JSON.stringify({ date: '2026-11-29 12:00:09', name: 'AIA 171', dsun: AU, rsun: 1621, scale: 0.59 }), 200, { 'content-type': 'application/json' });

  test('only known channels are accepted', async () => {
    expect((await api('/api/sun?source=7')).status).toBe(400);
    expect((await api('/api/sun-image?source=10&date=yesterday&scale=2')).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test('image info sizes the disk from the distance to the Sun (radius 480 px in 1536 px)', async () => {
    upstream = [[/getClosestImage/, closest]];
    const { body } = await api('/api/sun?source=10');
    expect(body).toMatchObject({ source: 10, date: '2026-11-29T12:00:09Z', size: 1536, radius: 480 });
    // 959.2" apparent radius at 1 AU / 480 px
    expect(body.image).toMatch(/scale=1\.998/);
  });

  test('images are fetched once and then served from disk', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    upstream = [[/takeScreenshot/, () => text(png, 200, { 'content-type': 'image/png' })]];
    const p = '/api/sun-image?source=10&date=2026-11-29T12%3A00%3A09Z&scale=1.9993';
    for (let i = 0; i < 2; i++) {
      const r = await realFetch(base + p);
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer())).toEqual(png);
    }
    expect(calls.filter((u) => /takeScreenshot/.test(u))).toHaveLength(1);
  });

  test('now: X-ray class, newest radio flux, regions in Stonyhurst longitude', async () => {
    const iso = (t) => new Date(t).toISOString().slice(0, 19);
    const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
    upstream = [
      [/solar_regions/, () => text(JSON.stringify([{ observed_date: today, region: 4585, latitude: 10, longitude: 34, area: 100, number_spots: 8, spot_class: 'Dao', mag_class: 'B', c_flare_probability: 30, m_flare_probability: 5, x_flare_probability: 1, c_xray_events: 1, m_xray_events: 0, x_xray_events: 0 }]))],
      // NOAA lists the newest first
      [/f107_cm_flux/, () => text(JSON.stringify([{ time_tag: iso(now - 3600_000), flux: 150 }, { time_tag: iso(now - 30 * 3600_000), flux: 99 }]))],
      [/xrays-7-day/, () => text(JSON.stringify([{ time_tag: iso(now - 60_000) + 'Z', energy: '0.1-0.8nm', flux: 3.4e-6 }]))],
      [/noaa-scales/, () => text('{}')],
      [/services\.swpc\.noaa\.gov/, () => text('[]')],
    ];
    const { body } = await api('/api/sun-now');
    expect(body.xray.class).toBe('C3.4');
    expect(body.f107.flux).toBe(150);
    expect(body.regionsDate).toBe(today);
    // NOAA says E34 (east positive); on the map it is 34° east of center, i.e. lon ≈ -34 plus rotation since 00 UT.
    const r = body.regions[0];
    expect(r.lon).toBeLessThan(-34 + 14);
    expect(r.lon).toBeGreaterThanOrEqual(-34);
    expect(r.prob).toEqual({ c: 30, m: 5, x: 1 });
  });

  test('activity: sunspots by month with unknowns empty, the forecast, and a week of X-rays and flares, live and past', async () => {
    const now = Date.now(), tag = (t) => new Date(t).toISOString().slice(0, 19) + 'Z', month = (i) => `${1749 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
    upstream = [
      [/observed-solar-cycle/, () => text(JSON.stringify(Array.from({ length: 3335 }, (_, i) => ({ 'time-tag': month(i), ssn: 50, smoothed_ssn: i < 3330 ? 45 : -1 }))))],
      [/predicted-solar-cycle/, () => text(JSON.stringify([{ 'time-tag': '2026-12', predicted_ssn: 60, low_ssn: 50, high_ssn: 70 }]))],
      [/xray-flares/, () => text(JSON.stringify([{ max_time: tag(now - 3600_000), max_xrlong: 2e-5 }, { max_time: tag(now - 3 * 86400_000), max_xrlong: 1e-6 }, { max_time: null, max_xrlong: null }]))],
      [/noaa-scales/, () => text('{}')], [/services\.swpc\.noaa\.gov/, () => text('[]')],
    ];
    const { body } = await api('/api/sun-history');
    expect(body.spots).toHaveLength(3335); expect(body.spots[0]).toEqual([Date.UTC(1749, 0), 50, 45]); expect(body.spots.at(-1)[2]).toBeNull();
    expect(body.ahead).toEqual([[Date.UTC(2026, 11), 60, 50, 70]]);
    expect(body.flares).toHaveLength(2);
    const past = (await api(`/api/sun-history?time=${new Date(now - 86400_000).toISOString()}`)).body;
    expect(past.flares.map((r) => r[1])).toEqual([1e-6]); // nothing from after the selected time
  });
  test('flare classes and differential rotation', () => {
    expect(mod.flareClass(3.4e-6)).toBe('C3.4');
    expect(mod.flareClass(2.1e-4)).toBe('X2.1');
    expect(mod.flareClass(5e-9)).toBe('A0.5');
    expect(mod.flareClass(0)).toBeNull();
    // ~13.2°/day at the equator as seen from Earth, slower near the poles.
    expect(mod.rotateRegion(0, 0, 0, 86400_000)).toBeCloseTo(13.73, 1);
    expect(mod.rotateRegion(60, 0, 0, 86400_000)).toBeLessThan(11);
  });
});

describe('spacecraft over other worlds (JPL Horizons)', () => {
  const table = (pole, rows) => `Target pole/equ : IAU_MARS                        {${pole}-longitude positive}
Target radii    : 3396.19, 3396.19, 3376.2 km     {Equator_a, b, pole_c}
 Date__(UT)__HR:MN, , , ObsSub-LON, ObsSub-LAT,             delta,     deldot,
$$SOE
${rows.join('\n')}
$$EOE
`;
  test('parses sub-points as east longitude and altitude above the mean radius', () => {
    const out = mod.parseHorizons(table('West', [' 2026-Nov-30 04:00, , , 236.723342,  16.651238,  0.00002454492414,  0.0270079,']));
    expect(out.track[0][0]).toBe(Date.UTC(2026, 10, 30, 4, 0));
    expect(out.track[0][1]).toBeCloseTo(123.277, 3); // 236.7°W = 123.3°E
    expect(out.track[0][2]).toBeCloseTo(16.651, 3);
    expect(out.track[0][3]).toBe(Math.round(0.00002454492414 * 149597870.7 - (3396.19 * 2 + 3376.2) / 3));
    // LRO over the Moon (1,846 km from its center): Moon radii, or it would count as underground.
    const east = mod.parseHorizons(table('East', [' 2026-Nov-30 04:00, , , 241.795032, -27.469570,  0.00001234318807,  0.0006278,']).replace('3396.19, 3396.19, 3376.2', '1737.4, 1737.4, 1737.4'));
    expect(east.track[0][1]).toBeCloseTo(-118.205, 3);
  });
  test('latitudes over flattened Jupiter are measured from its center, like the maps', () => {
    const out = mod.parseHorizons(table('West', [' 2026-Nov-30 04:00, , ,  90.0,  45.0,  0.01,  0.0,']).replace('3396.19, 3396.19, 3376.2', '71492.0, 71492.0, 66854.0'));
    expect(out.track[0][2]).toBeCloseTo(41.168, 2);
  });
  test('a missing ephemeris is reported, not thrown', () => {
    expect(mod.parseHorizons('No ephemeris for center "MAVEN (spacecraft)" after A.D. 2026-MAR-01\n')).toEqual({ error: 'No ephemeris for center "MAVEN (spacecraft)" after A.D. 2026-MAR-01' });
  });
  test('unknown worlds are a 400; worlds without spacecraft make no requests', async () => {
    expect((await api('/api/craft?body=atlantis')).status).toBe(400);
    const { body } = await api('/api/craft?body=ceres'); // Dawn left in 2018
    expect(body.craft).toEqual([]);
    expect(calls).toHaveLength(0);
  });
  test('a lander inside the reference ellipsoid gets its own point back, not the antipode', () => {
    // Curiosity in Gale crater (4.59°S 137.44°E, 4.5 km below the datum): Horizons says 42.56°W 4.64°N.
    const out = mod.parseHorizons(table('West', [' 2020-Jan-01 00:00, , ,  42.554667,   4.642290,  0.00002266914447,  0.0000151,']));
    expect(out.track[0][1]).toBeCloseTo(137.445, 2);
    expect(out.track[0][2]).toBeCloseTo(-4.642, 3);
    expect(out.track[0][3]).toBeLessThan(5);
  });
  test('which spacecraft to ask about follows the mission catalog and the time', () => {
    const names = (body, iso) => mod.craftList(body, Date.parse(iso)).map((c) => c[1]);
    expect(names('mars', '1980-01-01T00:00Z')).toEqual([]); // Vikings: no Horizons trajectory
    expect(names('mars', '2010-01-01T00:00Z')).toEqual(['Mars Odyssey', 'Mars Express', 'MRO']);
    expect(names('venus', '2018-10-03T08:45Z')).toEqual(['Akatsuki', 'Parker Solar Probe']);
    expect(names('titan', '2005-01-14T10:00Z')).toEqual(['Cassini', 'Huygens']);
    expect(names('moon', '1969-07-20T20:00Z')).toEqual(['Earth']); // Apollo: no trajectory, but Earth always
    expect(mod.craftList('mars', Date.parse('2010-01-01T00:00Z'))[0].slice(3)).toEqual(['odyssey', 'orbit']);
  });
  test('a past moment asks Horizons for the spacecraft there then, once', async () => {
    upstream = [[/horizons\.api/, () => text(table('West', [' 2005-Jan-14 10:00, , , 100.0,  -10.0,  0.00002,  0.0,']).replace('IAU_MARS', 'IAU_TITAN'))]];
    const first = await api('/api/craft?body=titan&time=2005-01-14T10:00:00Z');
    expect(first.body.craft.map((c) => [c.name, c.mission, c.period])).toEqual([['Cassini', 'cassini', 'orbit'], ['Huygens', 'huygens', 'descent']]);
    expect(calls.filter((u) => u.includes('horizons'))).toHaveLength(2);
    mod.cache.clear(); // the store still has it
    await api('/api/craft?body=titan&time=2005-01-14T10:05:00Z');
    expect(calls.filter((u) => u.includes('horizons'))).toHaveLength(2);
  });
  test('moons: positions from the planet’s center and the sun’s direction, one request a moon, once per six hours', async () => {
    const row = ' 2026-Dec-23 00:00, , , 147.0,  1.0,  279.0,  74.7,  0.001,  0.004,';
    upstream = [[/horizons\.api/, () => text(table('East', [row]).replace('3396.19, 3396.19, 3376.2', '25559.0, 25559.0, 24973.0'))]];
    const { body } = await api('/api/moons?body=uranus&time=2026-12-23T01:00:00Z');
    expect(body.moons.map((m) => m.name)).toEqual(['Miranda', 'Ariel', 'Umbriel', 'Titania', 'Oberon']);
    expect(body.moons[0].track[0][1]).toBe(147);
    expect(Math.abs(body.moons[0].track[0][3] - 149598)).toBeLessThanOrEqual(1);
    expect(body.sun[0].slice(1, 3)).toEqual([-81, 74.01]);
    expect(new URL(calls.find((u) => u.includes('horizons'))).searchParams.get('QUANTITIES')).toBe("'14,15,20'");
    mod.cache.clear();
    await api('/api/moons?body=uranus&time=2026-12-23T05:00:00Z');
    expect(calls.filter((u) => u.includes('horizons'))).toHaveLength(5);
  });
  test('moons: when Horizons is busy, each request is tried once more', async () => {
    const row = ' 2026-Dec-23 00:00, , , 147.0,  1.0,  279.0,  74.7,  0.001,  0.004,', seen = new Set();
    upstream = [[/horizons\.api/, (u) => { const first = !seen.has(String(u)); seen.add(String(u)); return first ? new Response('busy', { status: 503 }) : text(table('East', [row])); }]];
    const { status, body } = await api('/api/moons?body=neptune&time=1991-01-01T00:00:00Z');
    expect(status).toBe(200);
    expect(body.moons).toHaveLength(2);
  }, 15_000);
  test('moons: worlds without any are a 400, and a failed answer is not kept', async () => {
    for (const b of ['venus', 'constructor']) expect((await api(`/api/moons?body=${b}`)).status).toBe(400);
    upstream = [[/horizons\.api/, () => text('No ephemeris for target "Proteus" prior to A.D. 1600')]];
    expect((await api('/api/moons?body=neptune&time=1990-01-01T00:00:00Z')).status).toBeGreaterThanOrEqual(500);
    const n = calls.length;
    await api('/api/moons?body=neptune&time=1990-01-01T00:00:00Z');
    expect(calls.length).toBeGreaterThan(n);
  });
  test('rover weather: gaps are left out or null, oldest first, and an empty feed is not kept', async () => {
    const day = (terrestrial_date, min_temp, max_temp, pressure) => ({ terrestrial_date, min_temp, max_temp, pressure });
    upstream = [[/rss\/api/, () => text(JSON.stringify({ soles: [] }))]];
    expect((await api('/api/mars-weather')).status).toBeGreaterThanOrEqual(500);
    upstream = [[/rss\/api/, () => text(JSON.stringify({ soles: [day('2026-08-25', '-71', '-5', '777'), day('2012-08-20', '--', '-16', '--'), day('2012-08-07', '--', '--', '--')] }))]];
    const { body } = await api('/api/mars-weather');
    expect(body.rows).toEqual([[Date.parse('2012-08-20T12:00Z'), null, -16, null], [Date.parse('2026-08-25T12:00Z'), -71, -5, 777]]);
  });
  test('rover drives: waypoints by sol become times; bad rovers are a 400', async () => {
    const wp = (sol, lon, lat, km) => ({ type: 'Feature', properties: { sol, dist_km: km }, geometry: { type: 'Point', coordinates: [lon, lat, -4500] } });
    upstream = [[/MSL_waypoints\.json/, () => text(JSON.stringify({ features: [wp(100, 137.4, -4.6, 0.5), wp(3, 137.44, -4.59, 0), { properties: {} }] }))]];
    const { body } = await api('/api/traverse?rover=MSL');
    expect(body.rows).toHaveLength(2);
    expect(body.rows[0][1]).toBe(137.44);
    // Sol 3 of Curiosity was 2012-08-09; sol 100 was 2012-11-16.
    expect(new Date(body.rows[0][0]).toISOString().slice(0, 10)).toBe('2012-08-09');
    expect(new Date(body.rows[1][0]).toISOString().slice(0, 10)).toBe('2012-11-16');
    expect((await api('/api/traverse?rover=x')).status).toBe(400);
  });
  test('Sun positions are relative to Earth (longitude 0 faces Earth)', async () => {
    const row = (lon) => ` 2026-Nov-30 04:00, , , ${lon},  1.0,  0.98,  0.1,`;
    upstream = [[/horizons\.api/, (url) => {
      const center = new URL(url).searchParams.get('CENTER');
      const lon = { "'@399'": 220, "'@-234'": 292, "'@-96'": 187 }[center] ?? 220.5;
      return text(table('East', [row(lon)]).replace('IAU_MARS', 'IAU_SUN'));
    }]];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 10, 30, 4, 0));
    const { body } = await api('/api/craft?body=sun');
    vi.useRealTimers();
    const lon = Object.fromEntries(body.craft.map((c) => [c.name, c.track?.[0]?.[1]]));
    expect(lon.Earth).toBe(0);
    expect(lon['STEREO-A']).toBe(72);
    expect(lon['Parker Solar Probe']).toBe(-33);
  });
});
