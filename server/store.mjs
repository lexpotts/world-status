// Persistent storage for the relay: one SQLite file (Node's built-in node:sqlite, no deps).
//
//   kv         small cached responses that should survive restarts (volcano catalog, sea ice, …)
//   snapshots  time-indexed archives, compressed: aircraft, ships, aurora, daily fires, TLEs, GFS grids
//   series     tiny numeric time series, one row per timestamp: Kp, solar wind, IMF, X-ray flux
//
// Data is tiered by size so small, irreplaceable history is kept forever while bulky
// snapshots age out first. Images are deliberately not archived.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FEED_RETENTION } from './feeds.mjs';

const DAY = 86400_000;

/**
 * Retention per archive source. `tier` decides what goes first when the size cap is hit:
 * large → medium; small is never trimmed for space. `days: Infinity` = keep forever.
 */
export const RETENTION = {
  // small: KB per day, keep forever
  'swpc:kp': { tier: 'small', days: Infinity },
  'swpc:wind': { tier: 'small', days: Infinity },
  'swpc:mag': { tier: 'small', days: Infinity },
  'swpc:xray': { tier: 'small', days: Infinity },
  'swpc:f107': { tier: 'small', days: Infinity },
  'swpc:flares': { tier: 'small', days: Infinity },
  'swpc:regions': { tier: 'small', days: Infinity },
  'tle:stations': { tier: 'small', days: Infinity },
  'tle:visual': { tier: 'small', days: Infinity },
  'tle:gps-ops': { tier: 'small', days: Infinity },
  'whales:acartia': { tier: 'small', days: Infinity }, // upstream keeps 7 days
  // medium: ~0.5-1.5 MB per day
  'fires:viirs': { tier: 'medium', days: 90 },
  'gfs:surface': { tier: 'medium', days: 60 },
  'gfs:250': { tier: 'medium', days: 60 },
  'gfs:850': { tier: 'medium', days: 30 },
  'gfs:500': { tier: 'medium', days: 30 },
  'gfs:t2m': { tier: 'medium', days: 60 },
  'gfs:ozone': { tier: 'medium', days: 60 },
  aurora: { tier: 'medium', days: 30 },
  ...FEED_RETENTION,
  // large: several MB per day
  aircraft: { tier: 'large', days: 7 },
  ships: { tier: 'large', days: 7 },
};
const TIER_ORDER = ['large', 'medium']; // trimmed in this order when over the size cap
const retentionFor = (source) => RETENTION[source] ?? { tier: 'medium', days: 30 };

// Brotli for JSON (better ratio than gzip on our compact arrays); raw bytes stored as-is
// (GRIB2 is already packed).
const pack = (value) => (Buffer.isBuffer(value) ? { blob: value, enc: 'raw' } : { blob: zlib.brotliCompressSync(Buffer.from(JSON.stringify(value)), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 7 } }), enc: 'br' });
const unpack = (blob, enc) => (enc === 'raw' ? Buffer.from(blob) : JSON.parse(zlib.brotliDecompressSync(blob).toString()));

export class Store {
  /** @param {string} file path to the SQLite file, or ':memory:' */
  constructor(file, { maxBytes = 1024 * 1024 * 1024 } = {}) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.maxBytes = maxBytes;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, at INTEGER NOT NULL, enc TEXT NOT NULL, value BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots (source TEXT NOT NULL, t INTEGER NOT NULL, enc TEXT NOT NULL, value BLOB NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY (source, t));
      CREATE TABLE IF NOT EXISTS series (source TEXT NOT NULL, t INTEGER NOT NULL, v1 REAL, v2 REAL, v3 REAL, PRIMARY KEY (source, t));
    `);
    const q = (sql) => this.db.prepare(sql);
    this.q = {
      kvGet: q('SELECT at, enc, value FROM kv WHERE key = ?'),
      kvDel: q('DELETE FROM kv WHERE key = ?'),
      kvSet: q('INSERT INTO kv (key, at, enc, value) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at, enc = excluded.enc, value = excluded.value'),
      snapPut: q('INSERT OR REPLACE INTO snapshots (source, t, enc, value, bytes) VALUES (?, ?, ?, ?, ?)'),
      snapHas: q('SELECT 1 FROM snapshots WHERE source = ? AND t = ?'),
      snapAtOrBefore: q('SELECT t, enc, value FROM snapshots WHERE source = ? AND t <= ? ORDER BY t DESC LIMIT 1'),
      snapAtOrAfter: q('SELECT t, enc, value FROM snapshots WHERE source = ? AND t >= ? ORDER BY t ASC LIMIT 1'),
      snapLatest: q('SELECT t FROM snapshots WHERE source = ? ORDER BY t DESC LIMIT 1'),
      snapTimes: q('SELECT t FROM snapshots WHERE source = ? ORDER BY t'),
      seriesTimes: q('SELECT t FROM series WHERE source = ? ORDER BY t'),
      seriesPut: q('INSERT OR REPLACE INTO series (source, t, v1, v2, v3) VALUES (?, ?, ?, ?, ?)'),
      seriesRange: q('SELECT t, v1, v2, v3 FROM series WHERE source = ? AND t >= ? AND t <= ? ORDER BY t'),
      pruneOlder: q('DELETE FROM snapshots WHERE source = ? AND t < ?'),
      pruneSeries: q('DELETE FROM series WHERE source = ? AND t < ?'),
      oldestOfTier: q('SELECT source, t, bytes FROM snapshots WHERE source IN (SELECT value FROM json_each(?)) ORDER BY t ASC LIMIT 200'),
      deleteOne: q('DELETE FROM snapshots WHERE source = ? AND t = ?'),
      totalBytes: q('SELECT COALESCE(SUM(bytes), 0) AS b FROM snapshots'),
      stats: q('SELECT source, COUNT(*) AS n, MIN(t) AS oldest, MAX(t) AS newest, SUM(bytes) AS bytes FROM snapshots GROUP BY source'),
      seriesStats: q('SELECT source, COUNT(*) AS n, MIN(t) AS oldest, MAX(t) AS newest FROM series GROUP BY source'),
    };
  }

  // ---- kv: small cached values that should survive restarts
  kvGet(key) {
    const r = this.q.kvGet.get(key);
    return r ? { at: r.at, value: unpack(r.value, r.enc) } : null;
  }
  kvDelete(key) { this.q.kvDel.run(key); }
  kvSet(key, value, at = Date.now()) {
    const { blob, enc } = pack(value);
    this.q.kvSet.run(key, at, enc, blob);
  }

  // ---- snapshots: compressed, time-indexed archives
  put(source, t, value) {
    const { blob, enc } = pack(value);
    this.q.snapPut.run(source, Math.round(t), enc, blob, blob.length);
    return blob.length;
  }
  has(source, t) { return !!this.q.snapHas.get(source, Math.round(t)); }
  /** Every saved time of a source, snapshots or series. */
  times(source) { return [...this.q.snapTimes.all(source), ...this.q.seriesTimes.all(source)].map((r) => r.t); }
  latestTime(source) { return this.q.snapLatest.get(source)?.t ?? null; }
  /** Snapshot closest to `t` within `maxGapMs` (either side), or null. */
  nearest(source, t, maxGapMs = Infinity) {
    const a = this.q.snapAtOrBefore.get(source, t), b = this.q.snapAtOrAfter.get(source, t);
    const best = [a, b].filter(Boolean).sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0];
    if (!best || Math.abs(best.t - t) > maxGapMs) return null;
    return { t: best.t, value: unpack(best.value, best.enc) };
  }
  /** Latest snapshot at or before `t` within `maxGapMs`, or null. */
  atOrBefore(source, t, maxGapMs = Infinity) {
    const r = this.q.snapAtOrBefore.get(source, t);
    return r && t - r.t <= maxGapMs ? { t: r.t, value: unpack(r.value, r.enc) } : null;
  }

  // ---- series: one small row per timestamp (re-inserting the same time is a no-op update)
  putSeries(source, rows) {
    this.db.exec('BEGIN');
    try {
      for (const [t, v1 = null, v2 = null, v3 = null] of rows) this.q.seriesPut.run(source, Math.round(t), v1, v2, v3);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  series(source, from, to) {
    return this.q.seriesRange.all(source, from, to).map((r) => [r.t, r.v1, r.v2, r.v3].filter((v, i) => i === 0 || v !== null));
  }

  // ---- retention
  /** Drop data past each source's retention, then trim the largest tiers if over the size cap. */
  prune(now = Date.now()) {
    let removed = 0;
    for (const { source } of this.q.stats.all()) {
      const days = retentionFor(source).days;
      if (Number.isFinite(days)) removed += Number(this.q.pruneOlder.run(source, now - days * DAY).changes);
    }
    for (const { source } of this.q.seriesStats.all()) {
      const days = retentionFor(source).days;
      if (Number.isFinite(days)) removed += Number(this.q.pruneSeries.run(source, now - days * DAY).changes);
    }
    for (const tier of TIER_ORDER) {
      const sources = JSON.stringify(Object.keys(RETENTION).filter((s) => RETENTION[s].tier === tier));
      while (this.q.totalBytes.get().b > this.maxBytes) {
        const batch = this.q.oldestOfTier.all(sources);
        if (!batch.length) break;
        for (const r of batch) { this.q.deleteOne.run(r.source, r.t); removed++; if (this.q.totalBytes.get().b <= this.maxBytes) break; }
      }
    }
    return removed;
  }

  stats() {
    const snaps = this.q.stats.all().map((r) => ({ ...r, tier: retentionFor(r.source).tier, keepDays: retentionFor(r.source).days, bytes: Number(r.bytes) }));
    const series = this.q.seriesStats.all().map((r) => ({ ...r, tier: retentionFor(r.source).tier, keepDays: retentionFor(r.source).days }));
    let fileBytes = null;
    try { if (this.file !== ':memory:') fileBytes = fs.statSync(this.file).size; } catch { /* not yet written */ }
    return { file: this.file, fileBytes, archiveBytes: Number(this.q.totalBytes.get().b), maxBytes: this.maxBytes, snapshots: snaps, series };
  }

  close() { this.db.close(); }
}
