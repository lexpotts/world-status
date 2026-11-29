// Usage accounting behind the management page: classification, costs, limit windows,
// persistence across restarts, and the fetch wrapper.
import { describe, expect, test } from 'vitest';
import { classify, instrumentFetch, isFailure, Usage } from '../../server/usage.mjs';

const H = 3600_000;
const clock = (t0 = Date.UTC(2026, 10, 29, 12)) => { let t = t0; return { now: () => t, advance: (ms) => { t += ms; } }; };

describe('classify', () => {
  test.each([
    ['https://opensky-network.org/api/states/all', 'opensky'],
    ['https://auth.opensky-network.org/auth/realms/x', 'opensky_auth'],
    ['https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_NRT/world/1/2026-01-01', 'firms_api'],
    ['https://firms.modaps.eosdis.nasa.gov/data/active_fire/x.csv', 'firms_csv'],
    ['https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?x', 'nomads'],
    ['https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle', 'celestrak'],
    ['https://example.com/x', 'other'],
  ])('%s → %s', (url, id) => expect(classify(url)).toBe(id));
});

describe('Usage', () => {
  test('OpenSky global snapshots cost 4 credits against 400/day anonymous, 4,000 keyed', () => {
    const anon = new Usage({ env: {} });
    anon.record('https://opensky-network.org/api/states/all', 200);
    expect(anon.limitStatus('opensky')).toMatchObject({ used: 4, max: 400 });
    const keyed = new Usage({ env: { OPENSKY_CLIENT_ID: 'a', OPENSKY_CLIENT_SECRET: 'b' } });
    expect(keyed.limitStatus('opensky').max).toBe(4000);
  });

  test('short windows slide: NOMADS per-minute count drops after a minute', () => {
    const c = clock();
    const u = new Usage({ env: {}, now: c.now });
    for (let i = 0; i < 30; i++) u.record('https://nomads.ncep.noaa.gov/x', 200);
    expect(u.limitStatus('nomads').used).toBe(30);
    c.advance(61_000);
    expect(u.limitStatus('nomads').used).toBe(0);
  });

  test('CelesTrak is limited per group, so the busiest group is what counts', () => {
    const u = new Usage({ env: {} });
    u.record('https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle', 200);
    u.record('https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle', 200);
    expect(u.limitStatus('celestrak')).toMatchObject({ used: 1, max: 1 });
    u.record('https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle', 200);
    expect(u.limitStatus('celestrak').used).toBe(2); // over: a second visual download inside 2 h
  });

  test('a restart keeps the daily budget (hourly bins persist), not a fresh 0', () => {
    let saved;
    const c = clock();
    const a = new Usage({ env: {}, now: c.now, save: (v) => { saved = JSON.parse(JSON.stringify(v)); } });
    for (let i = 0; i < 10; i++) a.record('https://opensky-network.org/api/states/all', 200);
    a.flush();
    const b = new Usage({ env: {}, now: c.now, load: () => saved });
    expect(b.limitStatus('opensky').used).toBe(40);
    expect(b.snapshot().find((s) => s.id === 'opensky').last24h.n).toBe(10);
  });

  test('404 is a normal answer, not a failure; 429/5xx/network errors are', () => {
    expect([404, 200, 304].map(isFailure)).toEqual([false, false, false]);
    expect([0, 401, 403, 429, 500, 503].map(isFailure)).toEqual([true, true, true, true, true, true]);
    const u = new Usage({ env: {} });
    u.record('https://nomads.ncep.noaa.gov/x', 404);
    u.record('https://nomads.ncep.noaa.gov/x', 503, 'Service Unavailable');
    const s = u.snapshot().find((x) => x.id === 'nomads');
    expect(s.last24h).toEqual({ n: 2, errors: 1 });
    expect(s.lastError.message).toBe('Service Unavailable');
  });

  test('saved 404s from older versions are not shown as the last error', () => {
    const u = new Usage({ env: {}, load: () => ({ hours: {}, state: { nomads: { lastError: { t: 1, status: 404, message: 'HTTP 404' } } } }) });
    expect(u.state.get('nomads').lastError).toBeUndefined();
  });

  test('hourly view has 24 buckets ending now', () => {
    const c = clock();
    const u = new Usage({ env: {}, now: c.now });
    u.record('https://services.swpc.noaa.gov/x', 200);
    const s = u.snapshot().find((x) => x.id === 'swpc');
    expect(s.hourly).toHaveLength(24);
    expect(s.hourly.at(-1)[1]).toBe(1);
    expect(s.hourly.at(-1)[0]).toBe(Math.floor(c.now() / H) * H);
  });
});

describe('instrumentFetch', () => {
  test('counts upstream calls, records OpenSky’s remaining credits, ignores loopback', async () => {
    const u = new Usage({ env: {} });
    const base = async (url) => new Response('{}', { status: 200, headers: String(url).includes('opensky') ? { 'X-Rate-Limit-Remaining': '348' } : {} });
    const f = instrumentFetch(u, base);
    await f('https://opensky-network.org/api/states/all');
    await f('http://127.0.0.1:8787/api/status');
    expect(u.snapshot().find((s) => s.id === 'opensky').last24h.n).toBe(1); // one call counted
    expect(u.state.get('opensky').extra.remaining).toBe(348);
    // The provider's own count wins when it shows more usage than we counted.
    expect(u.limitStatus('opensky')).toMatchObject({ used: 52, source: 'provider' });
    expect(u.snapshot().some((s) => s.id === 'other')).toBe(false);
  });

  test('network errors are recorded and re-thrown', async () => {
    const u = new Usage({ env: {} });
    const f = instrumentFetch(u, async () => { throw new Error('ECONNRESET'); });
    await expect(f('https://nomads.ncep.noaa.gov/x')).rejects.toThrow('ECONNRESET');
    expect(u.state.get('nomads').lastError).toMatchObject({ status: 0, message: 'ECONNRESET' });
  });
});
