// AIS helpers shared by the relay (Node) and the app (browser): no Node or DOM APIs here.
import midTable from './mid.json' with { type: 'json' };

const MID = midTable.mid;

/** Flag state from the MMSI's Maritime Identification Digits (first 3 digits of a ship MMSI). */
export function flagFromMmsi(mmsi) {
  const s = String(mmsi);
  if (s.length !== 9) return null;
  // Special ranges carry the MID later in the number.
  const mid = /^(98|99)/.test(s) ? s.slice(2, 5) : /^111/.test(s) ? s.slice(3, 6) : /^00/.test(s) ? s.slice(2, 5) : /^0/.test(s) ? s.slice(1, 4) : s.slice(0, 3);
  return MID[mid] ? { mid, country: MID[mid] } : null;
}

/** What kind of station an MMSI belongs to (most are ships). */
export function mmsiKind(mmsi) {
  const s = String(mmsi);
  if (s.length !== 9) return 'other';
  if (s.startsWith('111')) return 'SAR aircraft';
  if (s.startsWith('99')) return 'aid to navigation';
  if (s.startsWith('98')) return 'craft associated with a ship';
  if (/^97[024]/.test(s)) return 'distress beacon';
  if (s.startsWith('00')) return 'coast station';
  if (s.startsWith('0')) return 'group of ships';
  return 'ship';
}

/** Human label for an AIS ship-type code (ITU-R M.1371). 0 / missing = not reported. */
export function aisTypeLabel(t) {
  if (t == null || t === 0) return null;
  const exact = { 30: 'Fishing', 31: 'Towing', 32: 'Towing (large)', 33: 'Dredging / underwater ops', 34: 'Diving ops', 35: 'Military ops', 36: 'Sailing', 37: 'Pleasure craft', 50: 'Pilot vessel', 51: 'Search and rescue', 52: 'Tug', 53: 'Port tender', 54: 'Anti-pollution', 55: 'Law enforcement', 58: 'Medical transport', 59: 'Noncombatant ship' };
  if (exact[t]) return exact[t];
  return { 2: 'Wing in ground', 4: 'High-speed craft', 6: 'Passenger', 7: 'Cargo', 8: 'Tanker', 9: 'Other' }[Math.floor(t / 10)] ?? null;
}
