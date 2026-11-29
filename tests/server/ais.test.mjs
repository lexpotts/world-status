// AIS connection resilience. On 2026-11-29 aisstream accepted TLS but never finished the
// WebSocket handshake; without a timeout the relay would hang forever and never retry.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A WebSocket stand-in the test drives by hand. */
class FakeSocket {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; FakeSocket.all.push(this); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; queueMicrotask(() => this.onclose?.({ code: 1006 })); }
  open() { this.onopen?.(); }
  message(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
}
const last = () => FakeSocket.all.at(-1);
const pos = (mmsi) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'TEST', latitude: 10, longitude: 20 }, Message: { PositionReport: { Sog: 12, Cog: 90, TrueHeading: 91 } } });

const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-ais-'));
let mod;
beforeAll(async () => {
  vi.stubEnv('WS_CACHE_DIR', cacheDir);
  vi.stubEnv('AISSTREAM_KEY', 'test-key');
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.useFakeTimers();
  mod = await import('../../server/index.mjs');
});
afterAll(() => { vi.useRealTimers(); mod?.closeStore(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
// One fake clock for the whole file: these tests follow one connection through its life.

describe('AIS connection', () => {
  test('a handshake that never completes times out and retries with backoff', async () => {
    const { handshakeMs, retryMinMs } = mod.AIS_TIMING;
    mod.startAis();
    const first = last();
    expect(mod.aisState.connecting).toBe(true);
    await vi.advanceTimersByTimeAsync(handshakeMs + 10);
    expect(first.closed).toBe(true);
    expect(mod.aisState.error).toMatch(/not responding/);
    expect(mod.aisState.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(retryMinMs + 10);
    expect(last()).not.toBe(first); // retried
    // Fails again: the next wait doubles.
    const before = Date.now();
    await vi.advanceTimersByTimeAsync(handshakeMs + 10);
    expect(mod.aisState.nextRetryAt - before).toBeGreaterThanOrEqual(2 * retryMinMs);
  });

  test('on connect it subscribes worldwide with the key, then tracks ships', async () => {
    await vi.advanceTimersByTimeAsync(5 * 60_000); // let the pending retry create a socket
    const s = last();
    s.open();
    expect(mod.aisState.connected).toBe(true);
    expect(s.sent[0]).toMatchObject({ APIKey: 'test-key', BoundingBoxes: [[[-90, -180], [90, 180]]] });
    s.message(pos(123456789));
    expect(mod.aisState.messages).toBeGreaterThan(0);
    expect(mod.aisState.error).toBeNull();
  });

  test('identity that arrives before the first position is kept and applied (the "all unknown" bug)', () => {
    const s = last();
    s.message({ MessageType: 'ShipStaticData', MetaData: { MMSI: 538005960, ShipName: 'BIG SHIP' }, Message: { ShipStaticData: { Name: 'BIG SHIP', Type: 84, Dimension: { A: 200, B: 50, C: 20, D: 22 } } } });
    s.message({ MessageType: 'PositionReport', MetaData: { MMSI: 538005960, ShipName: 'BIG SHIP', latitude: 25, longitude: 56 }, Message: { PositionReport: { Sog: 11, Cog: 300, TrueHeading: 301 } } });
    expect(mod.vessels().get(538005960)).toMatchObject({ type: 84, length: 250 });
    // The row the map draws ([mmsi, lon, lat, sog, cog, heading, name, t, type]) carries the type.
    const row = mod.shipsSnapshot().find((r) => r[0] === 538005960);
    expect(row[8]).toBe(84);
    expect(row[6]).toBe('BIG SHIP');
  });

  test('a connected stream that goes silent is reconnected', async () => {
    const s = last();
    await vi.advanceTimersByTimeAsync(mod.AIS_TIMING.silentMs + 20_000);
    expect(s.closed).toBe(true);
    expect(mod.aisState.error).toMatch(/silent/);
  });

  test('an error message from aisstream (e.g. bad key) is surfaced', async () => {
    await vi.advanceTimersByTimeAsync(mod.AIS_TIMING.retryMaxMs + 10);
    const s = last();
    s.open();
    s.message({ error: 'Api Key Is Not Valid' });
    expect(mod.aisState.error).toBe('Api Key Is Not Valid');
  });
});
