// Regression: the wind animation froze for good when one particle drifted past a pole and
// MapLibre threw on its latitude. These run the particle system against a fake canvas.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { WindParticles, type WindGrid, type WindHost } from '../../src/wind';

const noop = () => {};
function fakeCanvas(w = 400, h = 300) {
  const ctx = new Proxy({}, { get: () => noop, set: () => true });
  return { clientWidth: w, clientHeight: h, width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
}
// Strong northward wind everywhere so particles reach the pole quickly.
const grid: WindGrid = { level: 'surface', refTime: 0, validTime: 0, forecastHour: 0, nx: 2, ny: 2, lo1: 0, la1: 90, dx: 180, dy: 180, scale: 1, u: [0, 0, 0, 0], v: [80, 80, 80, 80] };

/** A host that behaves like MapLibre: throws on invalid latitudes. */
const strictHost = (overrides: Partial<WindHost> = {}): WindHost => ({
  project(lon, lat) {
    if (!(Math.abs(lat) <= 90)) throw new Error('Invalid LngLat latitude value: must be between -90 and 90');
    return [((lon + 180) / 360) * 400, ((90 - lat) / 180) * 300];
  },
  unproject: (x, y) => [(x / 400) * 360 - 180, 90 - (y / 300) * 180],
  degPerPx: () => 1,
  ...overrides,
});

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
});
afterEach(() => vi.unstubAllGlobals());
const runFrames = (n: number) => { for (let i = 0; i < n; i++) { const f = frames.shift(); if (!f) break; f(0); } };

describe('WindParticles', () => {
  test('particles crossing the pole never reach the host with an invalid latitude', () => {
    const w = new WindParticles(fakeCanvas(), strictHost());
    w.setGrid(grid);
    expect(() => runFrames(300)).not.toThrow();
  });

  test('when nothing on screen is on the planet, particles wait instead of keeping stale positions', () => {
    const host = strictHost({ unproject: () => null });
    const w = new WindParticles(fakeCanvas(), host);
    w.setGrid(grid);
    runFrames(50);
    expect((w as any).parts.every((p: any) => !p.ok)).toBe(true);
  });

  test('one failing frame does not stop the animation loop', () => {
    let fail = true;
    const host = strictHost({ degPerPx: () => { if (fail) { fail = false; throw new Error('boom'); } return 1; } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const w = new WindParticles(fakeCanvas(), host);
    w.setGrid(grid);
    runFrames(5);
    expect(warn).toHaveBeenCalledTimes(1);
    expect((w as any).frame).toBeGreaterThan(2); // kept animating after the failure
    expect(frames.length).toBe(1); // and is still scheduled
  });

  test('density scales with canvas area', () => {
    const w = new WindParticles(fakeCanvas(1000, 1000), strictHost());
    w.setGrid(grid);
    runFrames(1);
    expect((w as any).parts.length).toBe(Math.round(1000 * 1000 / 1000 * w.density));
  });
});
