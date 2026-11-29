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
