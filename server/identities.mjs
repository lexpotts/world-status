// Identity tables: the transient "who is this" data we see in live feeds (AIS static messages,
// OpenSky state vectors), kept permanently in the relay's SQLite database. Small (a few MB per
// year), so it's never trimmed.
//
//   vessels             one row per MMSI: latest name, type, call sign, IMO, size, destination, first/last seen
//   vessel_changes      a row whenever a vessel's name, call sign, IMO or type changes (renames, re-registrations)
//   aircraft            one row per ICAO 24-bit address: latest callsign, country of registration, first/last seen
//   aircraft_callsigns  every callsign an aircraft has used, with first/last seen

/** Fields whose changes are worth a history row (identity, not voyage details). */
export const TRACKED = ['name', 'callsign', 'imo', 'type'];
const COLS = ['name', 'type', 'callsign', 'imo', 'length', 'beam', 'draught', 'destination'];

export class IdentityStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS vessels (
        mmsi INTEGER PRIMARY KEY, name TEXT, type INTEGER, callsign TEXT, imo INTEGER,
        length REAL, beam REAL, draught REAL, destination TEXT,
        first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS vessel_changes (mmsi INTEGER NOT NULL, t INTEGER NOT NULL, field TEXT NOT NULL, old TEXT, new TEXT);
      CREATE INDEX IF NOT EXISTS vessel_changes_by_mmsi ON vessel_changes (mmsi, t);
      CREATE TABLE IF NOT EXISTS aircraft (
        icao24 TEXT PRIMARY KEY, callsign TEXT, country TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS aircraft_callsigns (
        icao24 TEXT NOT NULL, callsign TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
        PRIMARY KEY (icao24, callsign));
    `);
    const q = (sql) => db.prepare(sql);
    this.q = {
      allVessels: q(`SELECT mmsi, ${COLS.join(', ')}, first_seen, last_seen, updated FROM vessels`),
      upsertVessel: q(`INSERT INTO vessels (mmsi, ${COLS.join(', ')}, first_seen, last_seen, updated)
        VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?, ?)
        ON CONFLICT(mmsi) DO UPDATE SET ${COLS.map((c) => `${c} = excluded.${c}`).join(', ')},
          first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen), updated = excluded.updated`),
      addChange: q('INSERT INTO vessel_changes (mmsi, t, field, old, new) VALUES (?, ?, ?, ?, ?)'),
      changesFor: q('SELECT t, field, old, new FROM vessel_changes WHERE mmsi = ? ORDER BY t DESC LIMIT 50'),
      upsertAircraft: q(`INSERT INTO aircraft (icao24, callsign, country, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(icao24) DO UPDATE SET callsign = COALESCE(excluded.callsign, callsign), country = COALESCE(excluded.country, country),
          first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen)`),
      upsertCallsign: q(`INSERT INTO aircraft_callsigns (icao24, callsign, first_seen, last_seen) VALUES (?, ?, ?, ?)
        ON CONFLICT(icao24, callsign) DO UPDATE SET first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen)`),
      aircraft: q('SELECT icao24, callsign, country, first_seen, last_seen FROM aircraft WHERE icao24 = ?'),
      callsigns: q('SELECT callsign, first_seen, last_seen FROM aircraft_callsigns WHERE icao24 = ? ORDER BY last_seen DESC LIMIT 50'),
      counts: q(`SELECT (SELECT COUNT(*) FROM vessels) AS vessels, (SELECT COUNT(*) FROM vessel_changes) AS vesselChanges,
        (SELECT COUNT(*) FROM aircraft) AS aircraft, (SELECT COUNT(*) FROM aircraft_callsigns) AS aircraftCallsigns`),
    };
  }

  tx(fn) {
    this.db.exec('BEGIN');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  /** All vessels as { mmsi: record } (loaded once at start; the registry keeps them in memory). */
  loadVessels() {
    const out = new Map();
    for (const r of this.q.allVessels.all()) {
      const rec = {};
      for (const c of COLS) if (r[c] != null) rec[c] = r[c];
      rec.firstSeen = r.first_seen; rec.lastSeen = r.last_seen; rec.updated = r.updated;
      out.set(Number(r.mmsi), rec);
    }
    return out;
  }
  /** Write changed vessels and their identity changes in one transaction. */
  saveVessels(records, changes) {
    if (!records.length && !changes.length) return;
    this.tx(() => {
      for (const [mmsi, v] of records) {
        this.q.upsertVessel.run(mmsi, ...COLS.map((c) => v[c] ?? null), v.firstSeen ?? v.updated, v.lastSeen ?? v.updated, v.updated);
      }
      for (const c of changes) this.q.addChange.run(c.mmsi, c.t, c.field, c.old == null ? null : String(c.old), c.new == null ? null : String(c.new));
    });
  }
  vesselChanges(mmsi) { return this.q.changesFor.all(Number(mmsi)); }

  /**
   * Record the aircraft in one OpenSky snapshot. Rows are the relay's compact form:
   * [icao24, callsign, country, ...]. One transaction, ~10k upserts in well under a second.
   */
  recordAircraft(rows, t) {
    this.tx(() => {
      for (const r of rows) {
        const icao = r[0];
        if (!icao) continue;
        const cs = (r[1] || '').trim() || null;
        this.q.upsertAircraft.run(icao, cs, r[2] || null, t, t);
        if (cs) this.q.upsertCallsign.run(icao, cs, t, t);
      }
    });
  }
  aircraft(icao24) {
    const a = this.q.aircraft.get(String(icao24).toLowerCase());
    if (!a) return null;
    return {
      icao24: a.icao24, callsign: a.callsign, country: a.country, firstSeen: a.first_seen, lastSeen: a.last_seen,
      callsigns: this.q.callsigns.all(a.icao24).map((c) => ({ callsign: c.callsign, firstSeen: c.first_seen, lastSeen: c.last_seen })),
    };
  }
  counts() { return { ...this.q.counts.get() }; }
}
