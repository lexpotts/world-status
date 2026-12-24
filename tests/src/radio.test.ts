import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { radioCard, stopRadio, toggleRadio } from '../../src/radio';

const made: any[] = [];
beforeEach(() => { made.length = 0; vi.stubGlobal('Audio', class { on: Record<string, () => void> = {}; src = ''; paused = true; constructor() { made.push(this); }
  addEventListener(k: string, f: () => void) { this.on[k] = f; } play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } load() {} removeAttribute() { this.src = ''; } }); });
afterEach(() => { stopRadio(); vi.unstubAllGlobals(); });
const row: any = { id: 'a', lon: 1, lat: 1, t: null, name: 'One', n: 2, country: 'DE', stations: [{ name: '<One>', url: 'https://a.example/1', tags: 'news' }, { name: 'Two', url: 'https://a.example/2' }] };

test('nothing plays until pressed; one at a time; pressing again stops', () => {
  expect(radioCard(row)).toContain('&lt;One&gt;'); expect(made).toHaveLength(0);
  const drawn = vi.fn();
  toggleRadio('https://a.example/1', drawn); expect(radioCard(row)).toContain('connecting');
  made[0].on.playing(); expect(radioCard(row)).toContain('playing'); expect(drawn).toHaveBeenCalledTimes(2);
  toggleRadio('https://a.example/2', drawn); expect(made[0].paused).toBe(true); expect(made[0].src).toBe('');
  made[0].on.error(); expect(radioCard(row)).not.toContain('won’t play'); // the old one no longer matters
  toggleRadio('https://a.example/2', drawn); expect(made[1].paused).toBe(true); expect(radioCard(row)).not.toContain('aria-pressed="true"');
});
test('one that never starts is given up after 20 seconds', () => {
  vi.useFakeTimers();
  try { toggleRadio('https://a.example/1', () => {}); vi.advanceTimersByTime(19_000); expect(radioCard(row)).toContain('connecting'); vi.advanceTimersByTime(2000); expect(radioCard(row)).toContain('won’t play'); made[0].on.error(); expect(radioCard(row)).toContain('won’t play'); }
  finally { vi.useRealTimers(); }
});
test('a station that fails says so and can be tried again; only https', () => {
  toggleRadio('https://a.example/1', () => {}); made[0].on.error(); expect(radioCard(row)).toContain('won’t play');
  toggleRadio('https://a.example/1', () => {}); expect(made).toHaveLength(2);
  toggleRadio('javascript:alert(1)', () => {}); expect(made).toHaveLength(2);
});
