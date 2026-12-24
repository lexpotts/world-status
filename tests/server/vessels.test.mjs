// Ship identity from AIS static messages, flag from MMSI, and type labels.
import { describe, expect, test } from 'vitest';
import { motion, trailPieces, aisTypeLabel, flagFromMmsi, mmsiKind, VesselRegistry } from '../../server/vessels.mjs';
import { IdentityStore } from '../../server/identities.mjs';
import { Store } from '../../server/store.mjs';

const msg = (type, mmsi, body, name = '') => ({ MessageType: type, MetaData: { MMSI: mmsi, ShipName: name }, Message: { [type]: body } });

describe('VesselRegistry', () => {
  test('class A static data (type 5) gives name, type, size, IMO, call sign, destination', () => {
    const r = new VesselRegistry();
    r.ingest(msg('ShipStaticData', 431021739, { Name: 'FUJI MARU           ', Type: 52, CallSign: 'JD5244 ', ImoNumber: 0, Destination: '>JP TYO@@@', MaximumStaticDraught: 3.3, Dimension: { A: 14, B: 20, C: 4, D: 6 } }));
    expect(r.get(431021739)).toMatchObject({ name: 'FUJI MARU', type: 52, callsign: 'JD5244', destination: '>JP TYO', draught: 3.3, length: 34, beam: 10 });
    expect(r.get(431021739).imo).toBeUndefined(); // 0 = not available
  });

  test('class B static data arrives in two parts and both are kept', () => {
    const r = new VesselRegistry();
    r.ingest(msg('StaticDataReport', 227423050, { ReportA: { Name: 'ODYSSEY', Valid: true }, ReportB: { Valid: false } }));
    r.ingest(msg('StaticDataReport', 227423050, { ReportA: { Valid: false }, ReportB: { ShipType: 37, CallSign: 'FAB123', Dimension: { A: 8, B: 4, C: 2, D: 2 }, Valid: true } }));
    expect(r.get(227423050)).toMatchObject({ name: 'ODYSSEY', type: 37, callsign: 'FAB123', length: 12, beam: 4 });
  });

  test('extended class B position reports carry type and name too', () => {
    const r = new VesselRegistry();
    r.ingest(msg('ExtendedClassBPositionReport', 574100146, { Name: 'LR THUANPHAT 7082', Type: 30, Dimension: { A: 5, B: 5, C: 5, D: 5 } }));
    expect(r.get(574100146)).toMatchObject({ type: 30, length: 10 });
  });

  test('"not available" values (0, blank) never overwrite what we already know', () => {
    const r = new VesselRegistry();
    r.merge(1, { type: 70, name: 'CARGO ONE' });
    r.merge(1, { type: 0, name: '' });
    expect(r.get(1)).toMatchObject({ type: 70, name: 'CARGO ONE' });
  });

  test('identities are written to the database and come back after a restart', () => {
    const st = new Store(':memory:');
    const a = new VesselRegistry({ ids: new IdentityStore(st.db) });
    a.merge(222, { type: 70, name: 'CARGO TWO' });
    expect(a.flush()).toBeGreaterThan(0);
    const b = new VesselRegistry({ ids: new IdentityStore(st.db) }); // "restart"
    expect(b.get(222)).toMatchObject({ type: 70, name: 'CARGO TWO' });
    expect(b.get(222).firstSeen).toBeTypeOf('number');
    st.close();
  });
});

describe('identity history', () => {
  test('renames, new call signs and type changes are recorded; destinations are not', () => {
    const st = new Store(':memory:');
    let t = 1000;
    const ids = new IdentityStore(st.db);
    const r = new VesselRegistry({ ids, now: () => t });
    r.ingest(msg('ShipStaticData', 613000001, { Name: 'OLD NAME', Type: 80, CallSign: 'AB1', ImoNumber: 9000001, Destination: 'FUJAIRAH' }));
    t = 2000;
    r.ingest(msg('ShipStaticData', 613000001, { Name: 'NEW NAME', Type: 80, CallSign: 'XY9', ImoNumber: 9000001, Destination: 'SINGAPORE' }));
    r.flush();
    const changes = ids.vesselChanges(613000001);
    expect(changes.map((c) => [c.field, c.old, c.new])).toEqual(expect.arrayContaining([['name', 'OLD NAME', 'NEW NAME'], ['callsign', 'AB1', 'XY9']]));
    expect(changes.some((c) => c.field === 'destination')).toBe(false);
    expect(r.get(613000001).destination).toBe('SINGAPORE'); // latest kept
    st.close();
  });

  test('aisstream’s metadata name only fills gaps and never creates fake renames', () => {
    const st = new Store(':memory:');
    const ids = new IdentityStore(st.db);
    const r = new VesselRegistry({ ids });
    r.ingest(msg('ShipStaticData', 613000002, { Name: 'REAL NAME', Type: 70 }));
    r.ingest(msg('PositionReport', 613000002, { Sog: 1 }, 'REAL NAM')); // truncated metadata name
    r.flush();
    expect(r.get(613000002).name).toBe('REAL NAME');
    expect(ids.vesselChanges(613000002)).toEqual([]);
    st.close();
  });

  test('position spam only refreshes "last seen" in the database every 10 minutes', () => {
    const st = new Store(':memory:');
    let t = 0;
    const r = new VesselRegistry({ ids: new IdentityStore(st.db), now: () => t });
    r.merge(5, { type: 70 });
    r.flush();
    t = 60_000; r.seen(5, t);
    expect(r.flush()).toBe(0); // 1 min later: nothing to write
    t = 11 * 60_000; r.seen(5, t);
    expect(r.flush()).toBe(1);
    st.close();
  });
});

describe('aircraft identities', () => {
  test('every aircraft and every callsign it used are kept, with first/last seen', () => {
    const st = new Store(':memory:');
    const ids = new IdentityStore(st.db);
    ids.recordAircraft([['abc123', 'UAL1  ', 'United States'], ['def456', '', 'Germany']], 1000);
    ids.recordAircraft([['abc123', 'UAL1', 'United States']], 2000);
    ids.recordAircraft([['abc123', 'UAL99', 'United States']], 3000);
    const a = ids.aircraft('ABC123');
    expect(a).toMatchObject({ icao24: 'abc123', callsign: 'UAL99', country: 'United States', firstSeen: 1000, lastSeen: 3000 });
    expect(a.callsigns).toEqual([{ callsign: 'UAL99', firstSeen: 3000, lastSeen: 3000 }, { callsign: 'UAL1', firstSeen: 1000, lastSeen: 2000 }]);
    expect(ids.aircraft('def456')).toMatchObject({ callsign: null, country: 'Germany', callsigns: [] });
    expect(ids.counts()).toMatchObject({ aircraft: 2, aircraftCallsigns: 2 });
    st.close();
  });
});

describe('MMSI helpers', () => {
  test.each([
    [431021739, 'Japan'], [538005960, 'Marshall Islands'], [636012345, 'Liberia'], [351234567, 'Panama'],
    [419000001, 'India'], [422000001, 'Iran'], [412000001, 'China'], [366000001, 'United States'],
  ])('flag of %s is %s', (mmsi, country) => expect(flagFromMmsi(mmsi)?.country).toBe(country));

  test('special MMSI ranges', () => {
    expect(mmsiKind(992351234)).toBe('aid to navigation');
    expect(flagFromMmsi(992351234)?.country).toBe('United Kingdom'); // MID after the 99 prefix
    expect(mmsiKind(111232000)).toBe('SAR aircraft');
    expect(mmsiKind(970123456)).toBe('distress beacon');
    expect(mmsiKind(12345)).toBe('other');
    expect(flagFromMmsi(12345)).toBeNull();
  });

  test('ship type labels', () => {
    expect([aisTypeLabel(70), aisTypeLabel(84), aisTypeLabel(52), aisTypeLabel(30), aisTypeLabel(65)]).toEqual(['Cargo', 'Tanker', 'Tug', 'Fishing', 'Passenger']);
    expect(aisTypeLabel(0)).toBeNull();
    expect(aisTypeLabel(null)).toBeNull();
  });
});

test('"not available" codes are not speeds or directions', () => {
  expect(motion(102.3, 360, 511)).toEqual([null, null, null]);
  expect(motion(0, 0, 0)).toEqual([0, 0, 0]);
  expect(motion(12.5, 90, 511)).toEqual([12.5, 90, 90]);
  expect(motion(5, 360, 270)).toEqual([5, null, 270]);
  expect(motion(undefined, undefined, undefined)).toEqual([null, null, null]);
});
describe('trails', () => {
  const H = 3600_000;
  test('repeats go, long silences and impossible jumps split it', () => {
    const p = trailPieces([[0, 0, 0], [0, 0, 0], [0.2, 0, H], [0.4, 0, 2 * H], [0.6, 0, 20 * H], [0.8, 0, 21 * H], [50, 40, 22 * H], [50.1, 40, 23 * H], [9, 9, 23.5 * H]]);
    expect(p.map((x) => x.length)).toEqual([3, 2, 2]);
  });
  test('crossing ±180° is not a jump', () => expect(trailPieces([[179.9, 0, 0], [-179.9, 0, H]])).toHaveLength(1));
});
