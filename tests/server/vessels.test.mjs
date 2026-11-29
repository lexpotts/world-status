// Ship identity from AIS static messages, flag from MMSI, and type labels.
import { describe, expect, test } from 'vitest';
import { aisTypeLabel, flagFromMmsi, mmsiKind, VesselRegistry } from '../../server/vessels.mjs';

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

  test('identities persist through save/load and stale ones are dropped', () => {
    let saved;
    let t = 1_000 * 86400_000;
    const a = new VesselRegistry({ now: () => t, save: (v) => { saved = JSON.parse(JSON.stringify(v)); } });
    a.merge(111, { type: 80 });
    t += 200 * 86400_000;
    a.merge(222, { type: 70 });
    a.flush(180);
    const b = new VesselRegistry({ load: () => saved });
    expect(b.get(222)).toMatchObject({ type: 70 });
    expect(b.get(111)).toBeNull();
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
