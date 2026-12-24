import { expect, test } from 'vitest';
import { CALLSIGN, fits, km, parseAirframe, parseRoute } from '../../server/flights.mjs';
const a = (iata_code, longitude, latitude) => ({ iata_code, longitude, latitude, name: iata_code, municipality: iata_code, country_name: 'X' });
const r = parseRoute({ response: { flightroute: { callsign: 'DLH400', callsign_iata: 'LH400', airline: { name: 'Lufthansa' }, origin: a('FRA', 8.57, 50.03), destination: a('JFK', -73.78, 40.64) } } });
test('route and airframe are read, and gaps give null', () => {
  expect(r).toMatchObject({ flight: 'LH400', airline: 'Lufthansa', from: { code: 'FRA' }, to: { code: 'JFK' }, via: null });
  expect(parseRoute({ response: 'unknown callsign' })).toBeNull(); expect(parseAirframe({ response: 'unknown aircraft' })).toBeNull();
  expect(parseAirframe({ response: { aircraft: { type: 'A320', manufacturer: 'Airbus', registration: 'D-AB' } } })).toMatchObject({ type: 'Airbus A320', reg: 'D-AB', owner: null });
});
test('a route only fits an aircraft that is somewhere near it', () => {
  expect(km([0, 0], [180, 0])).toBeCloseTo(20015, 0);
  expect(fits(r, [-35, 54])).toBe(true); expect(fits(r, [8.6, 50])).toBe(true); expect(fits(r, [77, 28])).toBe(false);
});
test('callsigns that could change the address are refused', () => { for (const c of ['A/../B', 'AB?x=1', '', 'TOOLONGCALL']) expect(CALLSIGN.test(c)).toBe(false); expect(CALLSIGN.test('RYR4TK')).toBe(true); });
