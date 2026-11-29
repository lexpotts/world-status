// The management endpoint: it must never leak key values, and its actions must only run
// for POSTs from this machine carrying the admin header (blocks cross-site requests).
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const realFetch = globalThis.fetch;
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-admin-'));
const SECRETS = { AISSTREAM_KEY: 'ais-SECRET-123456', OPENSKY_CLIENT_ID: 'osky-ID-abcdef', OPENSKY_CLIENT_SECRET: 'osky-SECRET-987654', FIRMS_MAP_KEY: 'firms-SECRET-555', GFW_TOKEN: 'gfw-SECRET-777' };

let relay, base, mod;
beforeAll(async () => {
  vi.stubEnv('WS_CACHE_DIR', cacheDir);
  for (const [k, v] of Object.entries(SECRETS)) vi.stubEnv(k, v);
  vi.stubGlobal('fetch', (input, init) => (String(input).startsWith('http://127.0.0.1') ? realFetch(input, init) : Promise.reject(new Error('no network in tests'))));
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
const post = (p, headers = { 'X-WS-Admin': '1' }) => realFetch(base + p, { method: 'POST', headers });

describe('/api/admin', () => {
  test('reports keys as set without ever including their values', async () => {
    const r = await realFetch(`${base}/api/admin`);
    const text = await r.text();
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
    const j = JSON.parse(text);
    expect(j.keys.every((k) => k.configured)).toBe(true);
    expect(Object.keys(j)).toEqual(['server', 'keys', 'services', 'ais', 'identities', 'storage', 'jobs']);
  });

  test('lists every recorder job and the archive tiers', async () => {
    const j = await (await realFetch(`${base}/api/admin`)).json();
    expect(j.jobs.map((x) => x.name)).toEqual(mod.RECORDER_JOBS.map((x) => x.name));
    expect(j.storage.db.maxBytes).toBeGreaterThan(0);
    expect(j.services.find((s) => s.id === 'opensky').limit.max).toBe(4000); // keyed budget
  });
});

describe('admin actions', () => {
  test('GET is refused (actions change state)', async () => {
    expect((await realFetch(`${base}/api/admin/prune`)).status).toBe(405);
  });
  test('POST without the admin header is refused (what a cross-site form could send)', async () => {
    expect((await post('/api/admin/prune', {})).status).toBe(403);
  });
  test('the relay does not approve CORS preflights, so browsers can’t add the header cross-site', async () => {
    const r = await realFetch(`${base}/api/admin/prune`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-ws-admin' } });
    expect(r.headers.get('access-control-allow-headers')).toBeNull();
  });
  test('prune, clear-memory and run-job work from this machine', async () => {
    expect((await post('/api/admin/prune')).status).toBe(200);
    mod.cache.set('x', { value: 1, at: Date.now() });
    expect(await (await post('/api/admin/clear-memory')).json()).toEqual({ cleared: 1 });
    const r = await post('/api/admin/run-job?name=prune');
    expect(r.status).toBe(200);
    expect((await r.json()).lastOk).toBeTypeOf('number');
  });
  test('unknown action or job', async () => {
    expect((await post('/api/admin/format-disk')).status).toBe(404);
    expect((await post('/api/admin/run-job?name=nope')).status).toBe(400);
  });
});
