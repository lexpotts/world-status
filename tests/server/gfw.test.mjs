// Global Fishing Watch proxy: the token stays server-side, styles are created once per window,
// dates are clamped to what GFW has published, and its rate-limit header feeds the usage page.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const realFetch = globalThis.fetch;
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-gfw-'));
const TOKEN = 'gfw-test-token-SECRET';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
let calls = [];
function fakeFetch(input, init) {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  calls.push({ url, init });
  if (url.includes('/generate-png')) {
    const range = new URL(url).searchParams.get('date-range');
    return Promise.resolve(Response.json({
      colorRamp: { stepsByZoom: {} },
      // The real API answers with an internal host that refuses outside connections.
      url: `https://gateway.api.prod.globalfishingwatch.org/v3/4wings/tile/heatmap/{z}/{x}/{y}?format=PNG&interval=DAY&datasets[0]=public-global-presence:latest&date-range=${range}&style=eyJhIjoxfQ==`,
    }, { headers: { 'x-ratelimit-daily-remaining-requests': '49990' } }));
  }
  if (url.includes('/tile/heatmap/')) return Promise.resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
  return Promise.reject(new Error(`unexpected upstream ${url}`));
}

let relay, base, mod;
beforeAll(async () => {
  vi.stubEnv('WS_CACHE_DIR', cacheDir);
  vi.stubEnv('GFW_TOKEN', '');
  vi.stubGlobal('fetch', fakeFetch);
  mod = await import('../../server/index.mjs');
  relay = mod.createRelay();
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${relay.address().port}`;
});
afterAll(() => { relay?.close(); mod?.closeStore(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
beforeEach(() => { calls = []; });
const get = (p) => realFetch(base + p);

describe('Global Fishing Watch', () => {
  test('without a token the layer gets a "needs API key" note and nothing is requested', async () => {
    const res = await get('/api/gfw');
    // Never cached: once the token is added the browser must ask again.
    expect(res.headers.get('cache-control')).toBe('no-store');
    const r = await res.json();
    expect(r.short).toBe('needs API key');
    expect(r.unavailable).toMatch(/GFW_TOKEN/);
    expect(calls).toHaveLength(0);
  });

  test('windows are 7 days, end at the selected date, and never later than ~4 days ago', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(mod.gfwRange('2025-06-10', now)).toEqual({ from: '2025-06-04', to: '2025-06-10' });
    expect(mod.gfwRange('2026-11-28', now)).toEqual({ from: '2026-11-19', to: '2026-11-25' }); // clamped
    expect(mod.gfwRange(undefined, now).to).toBe('2026-11-25');
    expect(() => mod.gfwRange('2010-01-01', now)).toThrow(/2012/);
    expect(() => mod.gfwRange('June', now)).toThrow(/bad date/);
  });

  test('with a token: one style per window, tiles carry the token, the token never reaches the browser', async () => {
    vi.stubEnv('GFW_TOKEN', TOKEN);
    const info = await (await get('/api/gfw?date=2025-06-10')).json();
    expect(info).toMatchObject({ from: '2025-06-04', to: '2025-06-10' });
    expect(JSON.stringify(info)).not.toContain(TOKEN);
    expect(info.tiles).toMatch(/^\/api\/tiles\/gfw\/\{z\}\/\{x\}\/\{y\}\.png\?from=2025-06-04&to=2025-06-10&c=[0-9a-f]{6}$/);

    const tile = await get('/api/tiles/gfw/3/4/2.png?from=2025-06-04&to=2025-06-10');
    expect(tile.status).toBe(200);
    expect(tile.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await tile.arrayBuffer())).toEqual(PNG);
    await get('/api/tiles/gfw/3/5/2.png?from=2025-06-04&to=2025-06-10');

    const styles = calls.filter((c) => c.url.includes('generate-png'));
    const tiles = calls.filter((c) => c.url.includes('/tile/heatmap/'));
    expect(styles).toHaveLength(1); // created once, reused
    expect(styles[0].init.method).toBe('POST');
    expect(tiles).toHaveLength(2);
    for (const c of [...styles, ...tiles]) expect(c.init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(tiles[0].url).toMatch(/\/heatmap\/3\/4\/2\?/);
    expect(new URL(tiles[0].url).host).toBe('gateway.api.globalfishingwatch.org'); // not the internal .prod host
    expect(tiles[0].url).toContain('temporal-aggregation=true');
  });

  test('the same tile again is served from memory', async () => {
    await get('/api/tiles/gfw/3/4/2.png?from=2025-06-04&to=2025-06-10');
    expect(calls).toHaveLength(0);
  });

  test('bad tile requests are 400s', async () => {
    expect((await get('/api/tiles/gfw/3/4/2.png?from=x&to=y')).status).toBe(400);
    expect((await get('/api/tiles/gfw/13/0/0.png?from=2025-06-04&to=2025-06-10')).status).toBe(400);
  });

  test('GFW’s own remaining-requests header drives the usage meter', () => {
    const s = mod.usage().snapshot().find((x) => x.id === 'gfw');
    expect(s.extra.remaining).toBe(49990);
    expect(s.limit).toMatchObject({ max: 50000, source: 'provider', used: 10 });
  });
});
