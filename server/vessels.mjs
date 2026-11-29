// Vessel identity: what each ship says about itself in AIS static messages (name, type, size,
// call sign, IMO, destination), kept separately from positions because it arrives on different
// messages and far less often (class A every 6 min). Saved in the store so restarts keep it.
import { aisTypeLabel, flagFromMmsi, mmsiKind } from '../shared/ais.mjs';

export { aisTypeLabel, flagFromMmsi, mmsiKind };

const clean = (v) => (typeof v === 'string' ? v.replace(/@+$/, '').trim() : v) || null;
const dims = (d) => (d && (d.A || d.B) ? { length: d.A + d.B, beam: d.C + d.D } : {});

export class VesselRegistry {
  constructor({ load, save, now = () => Date.now() } = {}) {
    this.now = now;
    this.save = save;
    /** mmsi -> { name, type, callsign, imo, length, beam, destination, draught, updated } */
    this.byMmsi = new Map(Object.entries(load?.() ?? {}).map(([k, v]) => [Number(k), v]));
    this.dirty = false;
  }

  get(mmsi) { return this.byMmsi.get(Number(mmsi)) ?? null; }
  get size() { return this.byMmsi.size; }

  /** Merge fields from one AIS message. Zero / blank values mean "not available" and never overwrite. */
  merge(mmsi, fields) {
    const cur = this.byMmsi.get(mmsi) ?? {};
    let changed = false;
    for (const [k, v] of Object.entries(fields)) {
      if (v == null || v === '' || v === 0) continue;
      if (cur[k] !== v) { cur[k] = v; changed = true; }
    }
    if (changed || !this.byMmsi.has(mmsi)) {
      cur.updated = this.now();
      this.byMmsi.set(mmsi, cur);
      this.dirty = true;
    }
    return cur;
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
        // Every message's metadata carries aisstream's best-known name.
        if (m.MetaData.ShipName) this.merge(mmsi, { name: clean(m.MetaData.ShipName) });
        return false;
    }
  }

  /** Drop vessels not heard from in `days`, then persist if anything changed. */
  flush(days = 180) {
    const cutoff = this.now() - days * 86400_000;
    for (const [k, v] of this.byMmsi) if (v.updated < cutoff) { this.byMmsi.delete(k); this.dirty = true; }
    if (!this.dirty || !this.save) return false;
    this.save(Object.fromEntries(this.byMmsi));
    this.dirty = false;
    return true;
  }
}
