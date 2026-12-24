// Vessel identity: what each ship says about itself in AIS static messages (name, type, size,
// call sign, IMO, destination), kept separately from positions because it arrives on different
// messages and far less often (class A every 6 min).
//
// Everything is written through to the identity tables (server/identities.mjs): changed vessels
// every 30 s and on shutdown, plus a history row whenever a name, call sign, IMO or type changes.
import { aisTypeLabel, flagFromMmsi, mmsiKind } from '../shared/ais.mjs';
import { TRACKED } from './identities.mjs';

export { aisTypeLabel, flagFromMmsi, mmsiKind };

const clean = (v) => (typeof v === 'string' ? v.replace(/@+$/, '').replace(/\s+/g, ' ').trim() : v) || null;
const dims = (d) => (d && (d.A || d.B) ? { length: d.A + d.B, beam: d.C + d.D } : {});
/** Only persist "last seen" when it moved this much, so position spam doesn't mean constant writes. */
const LAST_SEEN_STEP = 10 * 60_000;

export class VesselRegistry {
  /** @param {{ ids?: import('./identities.mjs').IdentityStore, now?: () => number }} opts */
  constructor({ ids = null, now = () => Date.now() } = {}) {
    this.ids = ids;
    this.now = now;
    /** mmsi -> { name, type, callsign, imo, length, beam, destination, draught, firstSeen, lastSeen, updated } */
    this.byMmsi = ids ? ids.loadVessels() : new Map();
    this.dirty = new Set();
    this.changes = [];
    this.persistedSeen = new Map([...this.byMmsi].map(([k, v]) => [k, v.lastSeen ?? 0]));
  }

  get(mmsi) { return this.byMmsi.get(Number(mmsi)) ?? null; }
  get size() { return this.byMmsi.size; }

  /**
   * Merge fields from one AIS message. Zero / blank values mean "not available" and never overwrite.
   * With `fillOnly`, only empty fields are filled (used for aisstream's metadata name, which is a
   * best guess and would otherwise create spurious "rename" history).
   */
  merge(mmsi, fields, { fillOnly = false } = {}) {
    const t = this.now();
    let cur = this.byMmsi.get(mmsi);
    if (!cur) { cur = { firstSeen: t, lastSeen: t, updated: t }; this.byMmsi.set(mmsi, cur); this.dirty.add(mmsi); }
    for (const [k, v] of Object.entries(fields)) {
      if (v == null || v === '' || v === 0) continue;
      if (cur[k] === v || (fillOnly && cur[k] != null)) continue;
      if (TRACKED.includes(k) && cur[k] != null) this.changes.push({ mmsi, t, field: k, old: cur[k], new: v });
      cur[k] = v;
      cur.updated = t;
      this.dirty.add(mmsi);
    }
    this.seen(mmsi, t);
    return cur;
  }

  /** Note that we heard from this vessel (persisted at most every 10 minutes per vessel). */
  seen(mmsi, t = this.now()) {
    const cur = this.byMmsi.get(mmsi);
    if (!cur) return;
    cur.lastSeen = Math.max(cur.lastSeen ?? 0, t);
    if (t - (this.persistedSeen.get(mmsi) ?? 0) >= LAST_SEEN_STEP) this.dirty.add(mmsi);
  }

  /** Feed any aisstream message; returns true if it carried identity data. */
  ingest(m) {
    const mmsi = m.MetaData?.MMSI;
    if (!mmsi) return false;
    const msg = m.Message?.[m.MessageType];
    if (!msg) return false;
    switch (m.MessageType) {
      case 'ShipStaticData': // class A, type 5
        this.merge(mmsi, {
          name: clean(msg.Name), type: msg.Type, callsign: clean(msg.CallSign), imo: msg.ImoNumber,
          destination: clean(msg.Destination), draught: msg.MaximumStaticDraught, ...dims(msg.Dimension),
        });
        return true;
      case 'StaticDataReport': // class B, type 24 (part A = name, part B = type/callsign/size)
        if (msg.ReportA?.Valid) this.merge(mmsi, { name: clean(msg.ReportA.Name) });
        if (msg.ReportB?.Valid) this.merge(mmsi, { type: msg.ReportB.ShipType, callsign: clean(msg.ReportB.CallSign), ...dims(msg.ReportB.Dimension) });
        return true;
      case 'ExtendedClassBPositionReport': // class B, type 19 (position + identity)
        this.merge(mmsi, { name: clean(msg.Name), type: msg.Type, ...dims(msg.Dimension) });
        return true;
      default:
        // Position reports: aisstream's best-known name fills a gap, and the vessel was seen.
        this.merge(mmsi, { name: clean(m.MetaData.ShipName) }, { fillOnly: true });
        return false;
    }
  }

  /** Write changed vessels and identity history to the database. Returns how many rows were written. */
  flush() {
    if (!this.ids || (!this.dirty.size && !this.changes.length)) return 0;
    const rows = [...this.dirty].map((k) => [k, this.byMmsi.get(k)]).filter(([, v]) => v);
    const changes = this.changes;
    this.ids.saveVessels(rows, changes);
    for (const [k, v] of rows) this.persistedSeen.set(k, v.lastSeen ?? 0);
    this.dirty.clear();
    this.changes = [];
    return rows.length + changes.length;
  }
}

/** AIS says "not available" with codes: speed 102.3, course 360, heading 511. Gives [knots, course, heading], null when not known. */
export function motion(sog, cog, heading) {
  const deg = (x) => (typeof x === 'number' && x >= 0 && x < 360 ? x : null), course = deg(cog);
  return [typeof sog === 'number' && sog >= 0 && sog < 102.2 ? sog : null, course, deg(heading) ?? course];
}

/**
 * Where a ship has been: [lon, lat, tMs][] pieces from its rows in saved snapshots, oldest first. Split where it wasn't heard for
 * 6 hours, or where it would have had to go over 60 knots (two ships sharing a number, or a false position).
 */
export function trailPieces(points) {
  const pieces = [];
  let cur = [];
  for (const p of points) {
    const last = cur[cur.length - 1];
    if (last) {
      if (p[2] <= last[2]) continue; // the same report, still in the next snapshot
      const h = (p[2] - last[2]) / 3600_000, dx = ((((p[0] - last[0] + 180) % 360) + 360) % 360) - 180;
      const nm = 60 * Math.hypot(p[1] - last[1], dx * Math.cos((p[1] * Math.PI) / 180));
      if (h > 6 || nm / h > 60) { pieces.push(cur); cur = []; }
    }
    cur.push([p[0], p[1], p[2]]);
  }
  if (cur.length) pieces.push(cur);
  return pieces.filter((x) => x.length > 1);
}
