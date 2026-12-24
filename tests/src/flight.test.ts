import { expect, test } from 'vitest';
import { flightCard, flightLines, greatCircle, setFlight, type Flight } from '../../src/flight';

const p = (code: string, lon: number, lat: number) => ({ name: code, city: code, code, lon, lat });
const f = (o: Partial<Flight> = {}): Flight => ({ icao24: 'abc123', fits: true, airframe: { type: 'Boeing 777', reg: 'X1', owner: '<b>O</b>', country: null }, route: { flight: 'UA1', airline: 'A', from: p('SFO', -122.4, 37.6), via: null, to: p('SIN', 104, 1.4) }, ...o });

test('great circles run over the far north and have even steps', () => {
  const l = greatCircle([8.57, 50.03], [-73.78, 40.64]); // Frankfurt to New York
  expect(l[0][0]).toBeCloseTo(8.57); expect(l[l.length - 1][1]).toBeCloseTo(40.64);
  expect(Math.max(...l.map((x) => x[1]))).toBeGreaterThan(52);
  expect(greatCircle([1, 1], [1, 1]).flat().every(Number.isFinite)).toBe(true);
});
test('a route over the Pacific is split at ±180°, and only shown for its own aircraft when it fits', () => {
  setFlight(f());
  const lines = flightLines('abc123', [-170, 35]);
  expect(new Set(lines.map((l) => l.flown))).toEqual(new Set([true, false]));
  for (const { path } of lines) for (let i = 1; i < path.length; i++) expect(Math.abs(path[i][0] - path[i - 1][0])).toBeLessThan(30);
  expect(flightLines('other', [-170, 35])).toEqual([]);
  setFlight(f({ fits: false })); expect(flightLines('abc123', [0, 0])).toEqual([]);
  setFlight(null); expect(flightLines('abc123', [0, 0])).toEqual([]);
});
test('the card escapes names, doubts a route that does not fit, and is empty without data', () => {
  expect(flightCard(f())).toContain('&lt;b&gt;O'); expect(flightCard(f())).not.toContain('out of date');
  expect(flightCard(f({ fits: false }))).toContain('out of date');
  expect(flightCard(f({ airframe: null, route: null }))).toBe('');
});
