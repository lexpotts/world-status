// World Status data relay.
// Proxies and caches upstream feeds that either block browser CORS, have tight
// rate limits, or (AIS) need a long-lived socket. Run with: node server/index.mjs
import http from 'node:http';
import { decodeGrib2 } from './grib2.mjs';
import { Store } from './store.mjs';
import { instrumentFetch, SERVICES, Usage } from './usage.mjs';
import { parsePasses, passesUrl } from './asteroids.mjs';
import { CALLSIGN, fits, parseAirframe, parseRoute } from './flights.mjs';
import { aisTypeLabel, flagFromMmsi, mmsiKind, motion, trailPieces, VesselRegistry } from './vessels.mjs';
import { IdentityStore } from './identities.mjs';
import { presentAt, SOL0, SOL_MS } from '../shared/missions.mjs';
import { ARCHIVE_REACH, archiveRanges, gibsDomainUrl, parseGibsDomain } from './coverage.mjs';
import { createFeeds, FEEDS, FINNISH_SHIPS, parseFinnishShips } from './feeds.mjs';
import { GIBS_DATED, gibsSources } from '../shared/gibs-layers.mjs';
import {
  ACARTIA_URL, byDay, GULLS_URL, inatUrl, loadVultures, mergeReports, parseGulls, parseReports, parseSightings, parseTags,
  REPORT_DAYS, SIGHTING_DAYS, SIGHTING_TAXA, tagRanges, TOPP_URL, zipEntry,
} from './marine.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.RELAY_PORT || 8787);
// Loopback only by default: the relay has admin actions and no auth. RELAY_HOST=0.0.0.0 to expose it.
const HOST = process.env.RELAY_HOST || '127.0.0.1';
const STARTED = Date.now();
const UA = 'world-status/0.1 (personal dashboard)';
/** Disk cache for things worth keeping across restarts (planet textures, CelesTrak TLEs). */
export const CACHE_DIR = process.env.WS_CACHE_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache');

const H = 3600_000;
const DAY = 24 * H;

/** Persistent store (SQLite in the cache dir). Opened lazily so tests can point it elsewhere. */
let storeInstance = null;
export function store() {
  if (!storeInstance) {
    storeInstance = new Store(process.env.WS_DB || path.join(CACHE_DIR, 'world-status.db'), {
      maxBytes: (Number(process.env.WS_DB_MAX_MB) || 1024) * 1024 * 1024,
    });
  }
  return storeInstance;
}
export function closeStore() {
  usageInstance?.flush(); usageInstance = null;
  vesselsInstance?.flush(); vesselsInstance = null;
  identitiesInstance = null;
  storeInstance?.close(); storeInstance = null;
}
/** Identity tables (vessels, aircraft, their history) in the same SQLite file. */
let identitiesInstance = null;
export function identities() {
  identitiesInstance ??= new IdentityStore(store().db);
  return identitiesInstance;
}
/** Ship identities from AIS static messages, written through to the identity tables. */
let vesselsInstance = null;
export function vessels() {
  if (!vesselsInstance) {
    // One-time import of the old format (a single compressed blob saved every 5 min).
    const legacy = store().kvGet('ais:vessels');
    if (legacy) {
      const rows = Object.entries(legacy.value).map(([k, v]) => [Number(k), { ...v, firstSeen: v.updated, lastSeen: v.updated }]);
      identities().saveVessels(rows, []);
      store().kvDelete('ais:vessels');
    }
    vesselsInstance = new VesselRegistry({ ids: identities() });
  }
  return vesselsInstance;
}

/** Upstream usage counters (hourly bins persisted in the store). */
let usageInstance = null;
export function usage() {
  if (!usageInstance) {
    usageInstance = new Usage({ load: () => store().kvGet('usage')?.value, save: (v) => store().kvSet('usage', v) });
  }
  return usageInstance;
}
/** Every outbound request goes through this so it's counted per service (see server/usage.mjs). */
const upstream = (input, init) => instrumentFetch(usage(), (...a) => globalThis.fetch(...a))(input, init);

/**
 * TTL cache keyed by string; dedupes concurrent fetches and serves the last good value if the
 * upstream fails. With `persist`, values also live in the store, so a relay restart doesn't
 * re-request them and an outage right after a restart still has something to serve.
 */
export const cache = new Map();
export async function cached(key, ttlMs, loader, { persist = false } = {}) {
  let hit = cache.get(key);
  const now = Date.now();
  if (persist && !hit) {
    const saved = store().kvGet(key);
    if (saved) cache.set(key, (hit = { value: saved.value, at: saved.at }));
  }
  if (hit && hit.value !== undefined && now - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = loader()
    .then((value) => {
      cache.set(key, { value, at: Date.now() });
      if (persist) store().kvSet(key, value);
      return value;
    })
    .catch((err) => {
      // Serve stale data if we have it rather than failing the client.
      if (hit?.value !== undefined) {
        cache.set(key, { value: hit.value, at: hit.at });
        return hit.value;
      }
      cache.delete(key);
      throw err;
    });
  cache.set(key, { ...hit, pending });
  return pending;
}
/** Response for history the archive doesn't have: shown as a grey note, not an error. */
const notRecorded = (what, source) => {
  const since = store().stats().snapshots.find((r) => r.source === source)?.oldest;
  return {
    unavailable: `No ${what} recorded near this time. The relay archives ${what} while it runs` +
      (since ? ` (since ${new Date(since).toISOString().slice(0, 16).replace('T', ' ')} UTC).` : ' (nothing recorded yet).'),
    short: 'not recorded', rows: [],
  };
};

/** Thrown for invalid client input; answered with HTTP 400 instead of 502. */
export class BadRequest extends Error {}

async function get(url, { retry = 0, ...opts } = {}) {
  const ask = () => upstream(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  let res = await ask().catch((e) => { if (!retry) throw e; });
  if (retry && (!res || res.status >= 500)) { await new Promise((r) => setTimeout(r, 1500)); res = await ask(); }
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res;
}

// ---------------------------------------------------------------- point feeds (feeds.mjs)
// Some sources ask automated clients to say what they are; this says so without naming anyone.
const politeGet = (url) => get(url, { headers: { 'User-Agent': 'personal-dashboard/1.0', 'Digitraffic-User': 'personal-dashboard' }, signal: AbortSignal.timeout(45_000) });
export const feeds = createFeeds({
  get: politeGet,
  gunzip: async (res) => { const b = Buffer.from(await res.arrayBuffer()); return (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString(); },
  cached, store, notRecorded,
});

// ---------------------------------------------------------------- aircraft
// OpenSky: anonymous = ~400 credits/day, /states/all costs 4. With an API
// client (OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET) you get 4000+/day.
let openskyToken = null;
async function openskyAuthHeader() {
  const id = process.env.OPENSKY_CLIENT_ID;
  const secret = process.env.OPENSKY_CLIENT_SECRET;
  if (!id || !secret) return {};
  if (openskyToken && openskyToken.exp > Date.now() + 30_000) {
    return { Authorization: `Bearer ${openskyToken.token}` };
  }
  const res = await upstream(
    'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    },
  );
  if (!res.ok) throw new Error(`OpenSky auth failed: HTTP ${res.status}`);
  const j = await res.json();
  openskyToken = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return { Authorization: `Bearer ${openskyToken.token}` };
}

// OpenSky charges 4 credits per global /states/all call. Daily budgets: 400 credits anonymous
// (100 calls → one per 14.4 min), 4,000 with an API client (1,000 calls → one per 86 s).
// Refreshing faster than this burns the budget in a few hours and then every call fails with 429.
export function aircraftTtlMs(env = process.env) {
  return env.OPENSKY_CLIENT_ID && env.OPENSKY_CLIENT_SECRET ? 90_000 : 15 * 60_000;
}
const AIRCRAFT_TTL = aircraftTtlMs();
let openskyBackoffUntil = 0;
async function loadAircraft() {
  if (Date.now() < openskyBackoffUntil) throw new Error('OpenSky rate limit reached; waiting before retrying');
  const res = await upstream('https://opensky-network.org/api/states/all', { headers: { 'User-Agent': UA, ...(await openskyAuthHeader()) } });
  if (res.status === 429) {
    // OpenSky says how long until credits refill; respect it (cached() keeps serving the last snapshot).
    const wait = Number(res.headers.get('x-rate-limit-retry-after-seconds')) || 3600;
    openskyBackoffUntil = Date.now() + wait * 1000;
    throw new Error(`OpenSky rate limit reached; retrying in ${Math.round(wait / 60)} min`);
  }
  if (!res.ok) throw new Error(`OpenSky HTTP ${res.status}`);
  const j = await res.json();
  // Compact rows: [icao24, callsign, country, lon, lat, altM, onGround, velMs, track, vRate, squawk]
  const rows = [];
  for (const s of j.states || []) {
    if (s[5] == null || s[6] == null) continue;
    rows.push([s[0], (s[1] || '').trim(), s[2], s[5], s[6], s[13] ?? s[7], s[8], s[9], s[10], s[11], s[14]]);
  }
  const snap = { time: j.time, count: rows.length, rows };
  archiveAircraft(snap);
  identities().recordAircraft(rows, j.time * 1000); // every aircraft + callsign we've ever seen
  return snap;
}
/** Keep one aircraft snapshot per hour (~250 KB compressed), with positions rounded to ~100 m. */
function archiveAircraft(snap) {
  const t = snap.time * 1000;
  const last = store().latestTime('aircraft');
  if (last && t - last < 55 * 60_000) return;
  const r1 = (x, k) => (x == null ? null : Math.round(x * k) / k);
  store().put('aircraft', t, snap.rows.map((p) => [p[0], p[1], p[2], r1(p[3], 1e3), r1(p[4], 1e3), r1(p[5], 1), p[6], r1(p[7], 10), r1(p[8], 1), r1(p[9], 10), p[10]]));
}
function aircraftAt(t) {
  const s = store().nearest('aircraft', t, 40 * 60_000);
  return s ? { time: s.t / 1000, count: s.value.length, rows: s.value, recorded: true } : notRecorded('aircraft', 'aircraft');
}

// ---------------------------------------------------------------- fires
// NASA FIRMS public 24h global CSVs (no key needed for these files).
const FIRE_FEEDS = {
  modis: 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_24h.csv',
  viirs: 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv',
};
const FIRE_7D = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv';
async function loadFires(src) {
  const rows = parseFiresCsv(await (await get(FIRE_FEEDS[src])).text());
  return { source: src, count: rows.length, rows };
}
/** One UTC day of detections. Last 7 days come from the public 7-day file;
 *  older days need a free FIRMS MAP_KEY for the archive API. */
export async function loadFiresForDate(date) {
  const ageDays = (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(date)) / 86400_000;
  if (ageDays < 0) throw new BadRequest('date is in the future');
  // Archived days need no download at all (and outlive FIRMS's 7-day public window).
  const archived = store().atOrBefore('fires:viirs', Date.parse(date), 0);
  if (archived) return { source: 'archive', date, count: archived.value.length, rows: archived.value };
  if (ageDays <= 6) {
    const all = await load7dFires();
    const rows = all.filter((r) => r[5].startsWith(date));
    return { source: 'viirs-7d', date, count: rows.length, rows };
  }
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return { unavailable: 'Fire history beyond 7 days needs FIRMS_MAP_KEY in .env (free at firms.modaps.eosdis.nasa.gov/api/map_key).', rows: [] };
  // NRT covers roughly the last 2 months; standard-processing (SP) archives go back to 2000.
  for (const product of ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA20_SP', 'VIIRS_SNPP_SP', 'MODIS_SP']) {
    const res = await upstream(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${product}/world/1/${date}`, { headers: { 'User-Agent': UA } });
    if (!res.ok) continue;
    const text = await res.text();
    if (!text.startsWith('latitude') && !text.includes(',latitude')) {
      if (/invalid|key/i.test(text.slice(0, 200))) throw new Error(`FIRMS: ${text.slice(0, 120)}`);
      continue;
    }
    const rows = parseFiresCsv(text);
    if (rows.length) return { source: product, date, count: rows.length, rows };
  }
  return { source: 'none', date, count: 0, rows: [] };
}
async function load7dFires() {
  const all = await cached('fires:7d', 60 * 60_000, async () => parseFiresCsv(await (await get(FIRE_7D)).text()));
  archiveFireDays(all);
  return all;
}
/** Store each complete UTC day from the 7-day file once (~0.5 MB/day compressed). */
export function archiveFireDays(rows, today = new Date().toISOString().slice(0, 10)) {
  const byDay = new Map();
  for (const r of rows) {
    const d = r[5].slice(0, 10);
    if (d < today) (byDay.get(d) ?? byDay.set(d, []).get(d)).push(r);
  }
  let added = 0;
  for (const [d, dayRows] of byDay) {
    const t = Date.parse(d);
    // The oldest day in the 7-day file can be partial; skip it.
    if (t < Date.parse(today) - 6 * DAY || store().has('fires:viirs', t)) continue;
    store().put('fires:viirs', t, dayRows);
    added++;
  }
  return added;
}
export function parseFiresCsv(text) {
  const lines = text.split('\n');
  const head = lines[0].split(',');
  const ix = (n) => head.indexOf(n);
  const iLat = ix('latitude'), iLon = ix('longitude'), iFrp = ix('frp'), iConf = ix('confidence');
  const iDate = ix('acq_date'), iTime = ix('acq_time'), iDn = ix('daynight');
  const iBright = ix('brightness') >= 0 ? ix('brightness') : ix('bright_ti4');
  // Compact rows: [lon, lat, frp, brightness, confidence, "YYYY-MM-DD HHMM", daynight]
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c.length < head.length) continue;
    rows.push([+c[iLon], +c[iLat], +c[iFrp], +c[iBright], c[iConf], `${c[iDate]} ${String(c[iTime]).padStart(4, '0')}`, c[iDn]]);
  }
  return rows;
}

// ---------------------------------------------------------------- satellites
// CelesTrak asks clients not to re-download a group more than once per ~2h.
/** Orbital elements for a past date: archived set if we have one, else current ones (fine within ~2 weeks). */
async function satsAt(group, t) {
  const age = Date.now() - t;
  if (age < 3 * DAY) return null; // current elements are best
  const saved = TLE_ARCHIVED.has(group) ? store().atOrBefore(`tle:${group}`, t + DAY, 3 * DAY) : null;
  if (saved) return { ...parseTle(saved.value), group, archived: new Date(saved.t).toISOString().slice(0, 10) };
  if (age < 14 * DAY) return null;
  return {
    unavailable: TLE_ARCHIVED.has(group)
      ? 'No orbital elements archived near this date. The relay saves stations, visual and GPS sets daily while it runs.'
      : 'Only the stations, brightest and GPS groups are archived; current elements are only accurate for ~2 weeks.',
    short: 'not recorded', sats: [],
  };
}
function parseTle(text) {
  const l = text.split(/\r?\n/).filter(Boolean);
  const sats = [];
  for (let i = 0; i + 2 < l.length + 1; i += 3) { if (!l[i + 2]) break; sats.push([l[i].trim(), l[i + 1], l[i + 2]]); }
  return { count: sats.length, sats };
}
const SAT_GROUPS = new Set(['stations', 'visual', 'active', 'starlink', 'gps-ops', 'weather', 'geo', 'science', 'last-30-days']);
const CELESTRAK_MIN_AGE = 2 * 3600_000;
const TLE_ARCHIVED = new Set(['stations', 'visual', 'gps-ops']);
async function loadSats(group) {
  // CelesTrak updates every ~2 h and blocks IPs that re-download a group more often. The relay
  // restarts on every save in dev (node --watch), so keep the last copy on disk as well.
  const file = path.join(CACHE_DIR, `celestrak_${group}.tle`);
  let text = null;
  try {
    const st = await fs.stat(file);
    if (Date.now() - st.mtimeMs < CELESTRAK_MIN_AGE) text = await fs.readFile(file, 'utf8');
  } catch { /* no cached copy */ }
  if (text == null) {
    const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=tle`;
    text = await (await get(url)).text();
    // A real TLE file has "1 NNNNN" lines (CRLF line endings); errors come back as a plain sentence.
    if (!/\n1 \d/.test(text)) throw new Error(`CelesTrak: ${text.slice(0, 120)}`);
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(file, text);
  }
  // One TLE set per day for the small groups (~10-30 KB compressed) = accurate positions in the past.
  const day = Math.floor(Date.now() / DAY) * DAY;
  if (TLE_ARCHIVED.has(group) && !store().has(`tle:${group}`, day)) store().put(`tle:${group}`, day, text);
  const l = text.split(/\r?\n/).filter(Boolean);
  const sats = [];
  for (let i = 0; i + 2 < l.length + 1; i += 3) {
    if (!l[i + 2]) break;
    sats.push([l[i].trim(), l[i + 1], l[i + 2]]);
  }
  return { group, count: sats.length, sats };
}

// ---------------------------------------------------------------- ships (AIS)
// aisstream.io only allows server-side connections, so we hold one socket and
// keep the latest position per vessel in memory.
const ships = new Map(); // mmsi -> [lon, lat, sog, cog, heading, name, tMs, type]
export const aisState = { enabled: !!process.env.AISSTREAM_KEY, connected: false, connecting: false, error: null, messages: 0, attempts: 0, lastMessageAt: null, nextRetryAt: null };

// aisstream can accept TLS and then never finish the WebSocket handshake (seen 2026-11-29), and a
// stream can go quiet without closing. Without timeouts the socket hangs forever and never retries.
export const AIS_TIMING = { handshakeMs: 30_000, silentMs: 120_000, retryMinMs: 10_000, retryMaxMs: 5 * 60_000 };
let aisRetryMs = AIS_TIMING.retryMinMs;
let vesselSaver = null;
export function startAis() {
  if (!process.env.AISSTREAM_KEY) return;
  // Identity data is transient on the wire: write changes every 30 s (and on shutdown).
  vesselSaver ??= setInterval(() => vessels().flush(), 30_000);
  vesselSaver.unref?.();
  let lastMsg = 0, closed = false;
  aisState.connecting = true;
  aisState.attempts = (aisState.attempts ?? 0) + 1;
  const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
  ws.binaryType = 'arraybuffer';
  const dec = new TextDecoder();
  const giveUp = (why) => { if (!closed) { aisState.error = why; try { ws.close(); } catch { /* already closing */ } finish(); } };
  const handshake = setTimeout(() => giveUp(`aisstream not responding (no handshake in ${AIS_TIMING.handshakeMs / 1000} s)`), AIS_TIMING.handshakeMs);
  handshake.unref?.();
  const watchdog = setInterval(() => {
    if (aisState.connected && Date.now() - lastMsg > AIS_TIMING.silentMs) giveUp(`aisstream went silent for ${AIS_TIMING.silentMs / 1000} s; reconnecting`);
  }, 15_000);
  watchdog.unref?.();
  /** One cleanup + one scheduled retry per socket, with backoff while it keeps failing. */
  function finish() {
    if (closed) return;
    closed = true;
    clearTimeout(handshake);
    clearInterval(watchdog);
    aisState.connected = false;
    aisState.connecting = false;
    aisState.nextRetryAt = Date.now() + aisRetryMs;
    setTimeout(startAis, aisRetryMs).unref?.();
    aisRetryMs = Math.min(AIS_TIMING.retryMaxMs, aisRetryMs * 2);
  }
  ws.onopen = () => {
    clearTimeout(handshake);
    aisState.connected = true;
    aisState.connecting = false;
    aisState.error = null;
    lastMsg = Date.now();
    ws.send(JSON.stringify({
      APIKey: process.env.AISSTREAM_KEY,
      BoundingBoxes: [[[-90, -180], [90, 180]]],
      // Positions from all classes, plus identity: class A static (5), class B static (24), extended class B (19).
      FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport'],
    }));
  };
  ws.onmessage = (ev) => {
    lastMsg = Date.now();
    try {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : dec.decode(ev.data));
      if (m.error) { aisState.error = m.error; return; } // e.g. bad key: aisstream then closes
      const md = m.MetaData;
      if (!md) return;
      aisState.messages++;
      aisState.lastMessageAt = lastMsg;
      aisRetryMs = AIS_TIMING.retryMinMs; // healthy again
      // Identity is kept per vessel, independent of positions: it often arrives before the first
      // position (and used to be thrown away), and it outlives relay restarts.
      const info = vessels();
      info.ingest(m);
      const p = m.Message.PositionReport || m.Message.StandardClassBPositionReport || m.Message.ExtendedClassBPositionReport;
      if (!p || Math.abs(md.latitude) > 90) {
        // A static message for a ship we're already drawing: update its row right away.
        const row = ships.get(md.MMSI);
        const id = info.get(md.MMSI);
        if (row && id) { row[5] = id.name ?? row[5]; row[7] = id.type ?? row[7]; }
        return;
      }
      const id = info.get(md.MMSI);
      ships.set(md.MMSI, [
        +md.longitude.toFixed(5), +md.latitude.toFixed(5), ...motion(p.Sog, p.Cog, p.TrueHeading),
        id?.name ?? (md.ShipName || '').trim(), Date.now(), id?.type ?? null,
      ]);
    } catch { /* ignore malformed frames */ }
  };
  ws.onerror = (e) => { if (!aisState.error) aisState.error = String(e.message || 'connection failed'); };
  ws.onclose = () => finish();
}
/** Ships heard in the last 2 h before a restart come back from the archive, each with the time it was heard. */
export function restoreShips(now = Date.now()) {
  const saved = store().atOrBefore('ships', now, 2 * H);
  let n = 0;
  for (const [mmsi, ...row] of saved?.value ?? []) if (!ships.has(mmsi) && now - row[6] < 2 * H) { row.splice(2, 3, ...motion(row[2], row[3], row[4])); ships.set(mmsi, row); n++; }
  return n;
}
/** Finland's coast stations (open data, no key) fill in the Baltic, where the main feed hears little. */
export async function addFinnishShips(now = Date.now()) {
  const info = vessels();
  await cached('fi-vessels', H, async () => {
    const list = await (await politeGet(`${FINNISH_SHIPS}/vessels`)).json();
    for (const v of list) info.merge(v.mmsi, { name: v.name?.trim(), type: v.shipType, callsign: v.callSign?.trim(), imo: v.imo, destination: v.destination?.trim() }, { fillOnly: true });
    return list.length;
  }).catch(() => 0); // names are a bonus; positions still show
  let n = 0;
  for (const [mmsi, lon, lat, sog, cog, heading, t] of parseFinnishShips(await (await politeGet(`${FINNISH_SHIPS}/locations`)).json())) {
    if (now - t > 2 * H || (ships.get(mmsi)?.[6] ?? 0) >= t) continue;
    const id = info.get(mmsi);
    ships.set(mmsi, [+lon.toFixed(5), +lat.toFixed(5), sog, cog, heading, id?.name ?? '', t, id?.type ?? null]);
    n++;
  }
  return n;
}
// Drop vessels not heard from in 2 hours.
setInterval(() => {
  const cutoff = Date.now() - 2 * 3600_000;
  for (const [k, v] of ships) if (v[6] < cutoff) ships.delete(k);
}, 60_000).unref();


// ---------------------------------------------------------------- wind (GFS)
// NOAA NOMADS grib filter: 1° global u/v wind, ~150 KB per level. GFS runs every
// 6 h and is published ~3.5–5 h later; we pick the newest run that exists and
// the forecast hour (3-hourly) closest to the requested time.
const WIND_LEVELS = {
  surface: 'lev_10_m_above_ground',
  '850': 'lev_850_mb',
  '500': 'lev_500_mb',
  '250': 'lev_250_mb',
  t2m: 'lev_2_m_above_ground',
  ozone: 'all_lev', // total column: one value for the whole atmosphere
};
const GFS_VARS = { t2m: 'var_TMP=on', ozone: 'var_TOZNE=on' };
/** Decode a GFS GRIB2 buffer into the JSON grid the client uses. */
export function gribToGrid(buf, levelKey) {
  const msgs = decodeGrib2(buf);
  const q = (a) => Array.from(a, (x) => Math.round(x * 10));
  const base = (m) => ({
    level: levelKey, refTime: m.refTime, validTime: m.refTime + m.forecastHours * H, forecastHour: m.forecastHours,
    nx: m.ni, ny: m.nj, lo1: m.lo1, la1: m.la1, dx: m.di, dy: m.dj, scale: 0.1,
  });
  if (levelKey === 't2m') {
    const t = msgs.find((m) => m.category === 0 && m.parameter === 0);
    return t ? { ...base(t), values: q(t.values.map((k) => k - 273.15)) } : null;
  }
  if (levelKey === 'ozone') {
    const o = msgs.find((m) => m.category === 14 && m.parameter === 0); // Dobson units
    return o ? { ...base(o), values: q(o.values) } : null;
  }
  const u = msgs.find((m) => m.parameter === 2), v = msgs.find((m) => m.parameter === 3);
  return u && v ? { ...base(u), u: q(u.values), v: q(v.values) } : null;
}
async function fetchGfs(cycle, fh, levelKey) {
  const d = new Date(cycle);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const f = String(fh).padStart(3, '0');
  const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos` +
    `&file=gfs.t${hh}z.pgrb2.1p00.f${f}&${GFS_VARS[levelKey] ?? 'var_UGRD=on&var_VGRD=on'}&${WIND_LEVELS[levelKey]}=on`;
  const res = await upstream(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.toString('latin1', 0, 4) !== 'GRIB') return null;
  const grid = gribToGrid(buf, levelKey);
  if (!grid) return null;
  // Archive the packed GRIB (~80-150 KB). Prefer analyses (f000) over forecasts for the same valid time.
  const src = `gfs:${levelKey}`;
  if (fh === 0 || !store().has(src, grid.validTime)) store().put(src, grid.validTime, buf);
  return grid;
}
/** Grid valid within 90 min of `target` from the archive, if any. */
function gfsFromArchive(levelKey, target) {
  const s = store().nearest(`gfs:${levelKey}`, target, 90 * 60_000);
  return s ? { ...gribToGrid(s.value, levelKey), archived: true } : null;
}
async function loadWind(levelKey, target) {
  const saved = gfsFromArchive(levelKey, target);
  if (saved) return saved;
  let cycle = Math.floor(target / (6 * H)) * (6 * H);
  for (let tries = 0; tries < 8; tries++, cycle -= 6 * H) {
    if (cycle > Date.now()) continue;
    // NOMADS keeps ~10 days; don't spend requests (they rate-limit per IP) on runs it no longer has.
    if (Date.now() - cycle > 10.5 * DAY) break;
    const fh = Math.max(0, Math.min(384, Math.round((target - cycle) / (3 * H)) * 3));
    const grid = await cached(`gfs:${levelKey}:${cycle}:${fh}`, 24 * H, async () => {
      const g = await fetchGfs(cycle, fh, levelKey);
      if (!g) throw new Error('not published');
      return g;
    }).catch(() => null);
    if (grid) return grid;
  }
  return {
    unavailable: 'No GFS data for this time: NOAA keeps ~10 days and the relay archive (surface, jet stream, 2 m temperature, ozone every 6 h, kept 60 days) has nothing this close.',
    short: 'not recorded',
  };
}

/** Archive the newest published GFS analysis (f000) for the levels worth keeping. */
export async function recordGfs(levels = ['surface', '250', 't2m', 'ozone'], now = Date.now()) {
  let saved = 0;
  for (const level of levels) {
    // Runs publish ~3.5-5 h late; try the last few.
    for (let cycle = Math.floor(now / (6 * H)) * 6 * H, k = 0; k < 3; k++, cycle -= 6 * H) {
      if (store().has(`gfs:${level}`, cycle)) break; // already have this analysis
      const g = await fetchGfs(cycle, 0, level).catch(() => null);
      if (g) { saved++; break; }
    }
  }
  return saved;
}

// ---------------------------------------------------------------- space weather (NOAA SWPC)
// The raw real-time solar wind files are 1-3 MB of 1-minute data from several
// spacecraft; we keep the active source and thin it to 10-minute points.
async function loadSpaceWeather() {
  const j = async (u) => (await get(`https://services.swpc.noaa.gov/${u}`)).json();
  const [kp, scales, wind, mag, xr] = await Promise.all([
    j('products/noaa-planetary-k-index.json'),
    j('products/noaa-scales.json'),
    j('json/rtsw/rtsw_wind_1m.json'),
    j('json/rtsw/rtsw_mag_1m.json'),
    j('json/goes/primary/xrays-7-day.json'),
  ]);
  const t = (s) => Date.parse(s.endsWith('Z') ? s : s + 'Z');
  const thin = (rows, pick) => {
    const out = new Map();
    for (const r of rows) {
      if (r.active === false) continue;
      const k = Math.floor(t(r.time_tag) / 600_000) * 600_000;
      if (!out.has(k)) { const v = pick(r); if (v) out.set(k, [k, ...v]); }
    }
    return [...out.values()].sort((a, b) => a[0] - b[0]);
  };
  const out = {
    // [t, Kp]
    kp: kp.map((r) => [t(r.time_tag), +r.Kp]),
    scales: scales['0'] ? { R: +scales['0'].R.Scale, S: +scales['0'].S.Scale, G: +scales['0'].G.Scale } : null,
    // [t, speed km/s, density /cm3]
    wind: thin(wind, (r) => (r.proton_speed != null ? [r.proton_speed, r.proton_density] : null)),
    // [t, Bt nT, Bz nT]
    mag: thin(mag, (r) => (r.bt != null ? [r.bt, r.bz_gsm] : null)),
    // [t, long-wave X-ray flux W/m2]
    xray: thin(xr.filter((r) => r.energy === '0.1-0.8nm'), (r) => (r.flux > 0 ? [r.flux] : null)),
  };
  // NOAA only keeps 1-7 days of these; the archive keeps them forever (a few KB per day).
  store().putSeries('swpc:kp', out.kp);
  store().putSeries('swpc:wind', out.wind);
  store().putSeries('swpc:mag', out.mag);
  store().putSeries('swpc:xray', out.xray);
  return out;
}
/** Space weather around a past time from the archive (3 days before → 1 hour after). */
function spaceWeatherAt(t) {
  const from = t - 3 * DAY, to = t + H;
  const s = (k) => store().series(`swpc:${k}`, from, to);
  const out = { scales: null, kp: s('kp'), wind: s('wind'), mag: s('mag'), xray: s('xray'), archived: true };
  if (!out.kp.length && !out.wind.length) {
    return { ...out, unavailable: 'No space weather archived for this time (NOAA keeps 7 days; the relay archives from when it first ran).', short: 'not recorded' };
  }
  return out;
}

// ---------------------------------------------------------------- aurora (NOAA OVATION), archived every 30 min
async function loadAurora() {
  const d = await (await get('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json')).json();
  const cells = [];
  for (const [lon, lat, v] of d.coordinates) if (v >= 5) cells.push([lon > 180 ? lon - 360 : lon, lat, v]);
  const snap = { observed: d['Observation Time'], forecast: d['Forecast Time'], cells };
  const t = Date.parse(snap.forecast);
  const last = store().latestTime('aurora');
  if (!last || t - last >= 25 * 60_000) store().put('aurora', t, snap);
  return snap;
}
function auroraAt(t) {
  const s = store().nearest('aurora', t, 45 * 60_000);
  return s ? { ...s.value, archived: true } : { ...notRecorded('aurora forecasts', 'aurora'), cells: [] };
}

// ---------------------------------------------------------------- ships: archived every 30 min while AIS runs
export function shipsSnapshot() {
  return [...ships.entries()].map(([k, v]) => [k, ...v]);
}
function archiveShips(now = Date.now()) {
  if (!ships.size) return false;
  const r = (x) => (x == null ? null : Math.round(x * 1e3) / 1e3);
  store().put('ships', now, shipsSnapshot().map((s) => [s[0], r(s[1]), r(s[2]), s[3], s[4], s[5], s[6], s[7], s[8]]));
  return true;
}
function shipsAt(t) {
  const s = store().nearest('ships', t, 25 * 60_000);
  // Snapshots from before 24 December 2026 hold the "not available" codes as if they were readings.
  return s ? { count: s.value.length, rows: s.value.map((r) => [...r.slice(0, 3), ...motion(r[3], r[4], r[5]), ...r.slice(6)]), recorded: true } : notRecorded('ships', 'ships');
}

/** The last 3 days of one ship, from the archive. Reading takes a while, so other requests get a turn in between. */
const TRAIL_MS = 3 * DAY;
async function shipTrail(mmsi, t) {
  const to = t ?? Date.now(), points = [];
  for (const at of store().times('ships').filter((x) => x > to - TRAIL_MS && x <= to).sort((a, b) => a - b)) {
    const r = store().nearest('ships', at, 1)?.value.find((x) => x[0] === mmsi);
    if (r) points.push([r[1], r[2], r[7]]);
    await new Promise((ok) => setImmediate(ok));
  }
  const now = t == null ? ships.get(mmsi) : null;
  if (now) points.push([now[0], now[1], now[6]]);
  return { mmsi, pieces: trailPieces(points) };
}

// ---------------------------------------------------------------- volcanoes (Smithsonian GVP)
async function loadVolcanoes() {
  const wfs = (type, extra = '') =>
    get(`https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=GVP-VOTW:${type}&outputFormat=application/json${extra}`).then((r) => r.json());
  const [vol, eru] = await Promise.all([wfs('Smithsonian_VOTW_Holocene_Volcanoes'), wfs('E3WebApp_Eruptions1960')]);
  // [number, name, lon, lat, type, lastEruptionYear, country]
  const volcanoes = vol.features.map((f) => {
    const p = f.properties;
    return [p.Volcano_Number, p.Volcano_Name, f.geometry.coordinates[0], f.geometry.coordinates[1], p.Primary_Volcano_Type, p.Last_Eruption_Year, p.Country];
  });
  // [volcanoNumber, startMs, endMs|null (continuing), VEI]
  const d = (y, m, dd) => (y ? Date.UTC(y, (m || 1) - 1, dd || 1) : null);
  const eruptions = eru.features.map((f) => {
    const p = f.properties;
    const cont = String(p.ContinuingEruption).toLowerCase() === 'true';
    return [p.VolcanoNumber, d(p.StartDateYear, p.StartDateMonth, p.StartDateDay), cont ? null : d(p.EndDateYear, p.EndDateMonth, p.EndDateDay), p.ExplosivityIndexMax];
  }).filter((e) => e[1] != null);
  return { volcanoes, eruptions };
}

// ---------------------------------------------------------------- sea ice extent (NSIDC)
async function loadSeaIceSeries(hemi) {
  const H = hemi === 'north' ? 'N' : 'S';
  const text = await (await get(`https://noaadata.apps.nsidc.org/NOAA/G02135/${hemi}/daily/data/${H}_seaice_extent_daily_v4.0.csv`)).text();
  const rows = [];
  for (const line of text.split('\n').slice(2)) {
    const c = line.split(',');
    if (c.length < 4) continue;
    const y = +c[0], m = +c[1], dd = +c[2], ext = +c[3];
    if (!y || !(ext > 0)) continue;
    rows.push([Date.UTC(y, m - 1, dd), ext]);
  }
  return rows;
}
const doy = (t) => Math.floor((t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / 86400_000);
async function seaIceSummary(dateMs) {
  const out = {};
  for (const hemi of ['north', 'south']) {
    const rows = await cached(`seaice:${hemi}`, 12 * H, () => loadSeaIceSeries(hemi), { persist: true });
    // 1981-2010 median per day of year, and record low per day of year.
    const byDoy = Array.from({ length: 366 }, () => []);
    const minByDoy = Array(366).fill(null);
    for (const [t, e] of rows) {
      const y = new Date(t).getUTCFullYear(), k = Math.min(365, doy(t));
      if (y >= 1981 && y <= 2010) byDoy[k].push(e);
      if (y >= 1979 && (!minByDoy[k] || e < minByDoy[k][1])) minByDoy[k] = [y, e];
    }
    const median = byDoy.map((a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.floor(s.length / 2)].toFixed(3); });
    const target = dateMs ?? rows[rows.length - 1][0];
    let at = null;
    for (const r of rows) { if (r[0] <= target + 12 * H) at = r; else break; }
    const year = new Date(at[0]).getUTCFullYear();
    out[hemi] = {
      date: at[0], extent: at[1], median: median[Math.min(365, doy(at[0]))], recordLow: minByDoy[Math.min(365, doy(at[0]))],
      // This year's curve (up to the date) for the sparkline, plus the median curve.
      year, series: rows.filter((r) => new Date(r[0]).getUTCFullYear() === year && r[0] <= at[0]).map((r) => [doy(r[0]), r[1]]),
      medianCurve: median,
    };
  }
  return out;
}

// ---------------------------------------------------------------- tile proxy (sources without CORS)
const TILE_SOURCES = {
  itslive: (z, x, y) => `https://glacierflow.nyc3.digitaloceanspaces.com/webmaps/vel_map/${z}/${x}/${y}.png`,
};
const tileCache = new Map(); // key -> { buf, type }, simple LRU
async function proxyTile(src, z, x, y) {
  const key = `${src}/${z}/${x}/${y}`;
  const hit = tileCache.get(key);
  if (hit) { tileCache.delete(key); tileCache.set(key, hit); return hit; }
  const res = await upstream(TILE_SOURCES[src](z, x, y), { headers: { 'User-Agent': UA } });
  if (res.status === 404 || res.status === 403) return { buf: Buffer.alloc(0), type: 'image/png', empty: true };
  if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
  const v = { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || 'image/png' };
  tileCache.set(key, v);
  if (tileCache.size > 800) tileCache.delete(tileCache.keys().next().value);
  return v;
}

// ---------------------------------------------------------------- Global Fishing Watch vessel presence
// Satellite + terrestrial AIS, all vessel types, 2012 → ~96 h ago. Non-commercial use only (CC BY-NC 4.0),
// "Powered by Global Fishing Watch" attribution, 50,000 requests/day per user, and the token must stay
// server-side. One POST creates a style (tile URL template) per date range; every tile is one request.
const GFW = 'https://gateway.api.globalfishingwatch.org/v3/4wings';
export const GFW_DELAY_DAYS = 4;
export const GFW_WINDOW_DAYS = 7;
/** Heatmap color. Part of the cache keys and tile URLs, so changing it can't serve stale images. */
const GFW_COLOR = '5ff3ff';
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
/** The 7-day window ending at `date` (YYYY-MM-DD), clamped to what GFW has published. */
export function gfwRange(date, now = Date.now()) {
  if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequest('bad date');
  const latest = Math.floor(now / DAY) * DAY - GFW_DELAY_DAYS * DAY;
  let end = date ? Math.min(Date.parse(date), latest) : latest;
  if (end < Date.parse('2012-01-07')) throw new BadRequest('GFW vessel presence starts in 2012');
  return { from: isoDay(end - (GFW_WINDOW_DAYS - 1) * DAY), to: isoDay(end) };
}
const gfwAuth = () => ({ Authorization: `Bearer ${process.env.GFW_TOKEN}`, 'User-Agent': UA });
/** Tile URL template (with GFW's style blob) for a date range; created once and kept in the store. */
async function gfwStyle(from, to) {
  return cached(`gfw:style:${from}:${to}:${GFW_COLOR}`, 30 * DAY, async () => {
    const q = new URLSearchParams({ interval: 'DAY', 'datasets[0]': 'public-global-presence:latest', 'date-range': `${from},${to}`, color: `#${GFW_COLOR}` });
    const res = await upstream(`${GFW}/generate-png?${q}`, { method: 'POST', headers: gfwAuth() });
    if (res.status === 401 || res.status === 403) throw new Error(`GFW refused the token (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`GFW generate-png HTTP ${res.status}`);
    const j = await res.json();
    if (!j.url) throw new Error('GFW returned no tile URL');
    return { url: j.url };
  }, { persist: true });
}
async function gfwInfo(date) {
  if (!process.env.GFW_TOKEN) {
    return { unavailable: 'Add GFW_TOKEN to .env (free, non-commercial: globalfishingwatch.org/our-apis/tokens) and restart.', short: 'needs API key' };
  }
  const { from, to } = gfwRange(date);
  await gfwStyle(from, to); // fail here (with a message) rather than on every tile
  return { from, to, tiles: `/api/tiles/gfw/{z}/{x}/{y}.png?from=${from}&to=${to}&c=${GFW_COLOR}` };
}
async function gfwTile(z, x, y, from, to) {
  if (!process.env.GFW_TOKEN) throw new BadRequest('GFW_TOKEN not set');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new BadRequest('bad date range');
  if (+z > 12) throw new BadRequest('max zoom 12');
  const key = `gfw/${from}/${to}/${GFW_COLOR}/${z}/${x}/${y}`;
  const hit = tileCache.get(key);
  if (hit) { tileCache.delete(key); tileCache.set(key, hit); return hit; }
  const { url } = await gfwStyle(from, to);
  // GFW returns the template with raw spaces/quotes in places; let URL() encode it.
  const tileUrl = new URL(url.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  // generate-png answers with an internal host (gateway.api.prod...) that resets outside connections;
  // the same path works on the documented public gateway.
  tileUrl.host = new URL(GFW).host;
  tileUrl.searchParams.set('temporal-aggregation', 'true'); // one image for the whole window
  const res = await upstream(tileUrl.href, { headers: gfwAuth() });
  if (res.status === 404 || res.status === 204) return { buf: Buffer.alloc(0), type: 'image/png', empty: true };
  if (res.status === 429) throw new Error('GFW daily request limit reached (resets within 24 h)');
  if (!res.ok) throw new Error(`GFW tile HTTP ${res.status}`);
  const v = { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || 'image/png' };
  tileCache.set(key, v);
  if (tileCache.size > 800) tileCache.delete(tileCache.keys().next().value);
  return v;
}

/**
 * Everything we know about one vessel: its own AIS broadcasts, the flag implied by its MMSI, and
 * Global Fishing Watch's identity record (flag, IMO, history, its own vessel classification).
 * GFW is asked once per vessel per 30 days (cached in the store) — one request per click.
 */
async function vesselDetails(mmsi) {
  if (!/^\d{9}$/.test(mmsi ?? '')) throw new BadRequest('mmsi must be 9 digits');
  const own = vessels().get(mmsi);
  let gfw = null;
  if (process.env.GFW_TOKEN) {
    gfw = await cached(`gfw:vessel:${mmsi}`, 30 * DAY, async () => {
      const q = new URLSearchParams({ query: mmsi, 'datasets[0]': 'public-global-vessel-identity:latest' });
      const res = await upstream(`https://gateway.api.globalfishingwatch.org/v3/vessels/search?${q}`, { headers: gfwAuth() });
      if (!res.ok) throw new Error(`GFW vessel search HTTP ${res.status}`);
      const j = await res.json();
      const e = (j.entries ?? []).find((x) => (x.selfReportedInfo ?? []).some((r) => r.ssvid === mmsi)) ?? j.entries?.[0];
      if (!e) return { found: false };
      const self = [...(e.selfReportedInfo ?? [])].filter((r) => r.ssvid === mmsi).sort((a, b) => (b.transmissionDateTo ?? '').localeCompare(a.transmissionDateTo ?? ''))[0] ?? e.selfReportedInfo?.[0] ?? {};
      const combined = e.combinedSourcesInfo?.[0] ?? {};
      const latest = (arr) => [...(arr ?? [])].sort((a, b) => (b.yearTo ?? 0) - (a.yearTo ?? 0))[0];
      const reg = e.registryInfo?.[0];
      return {
        found: true, vesselId: self.id ?? combined.vesselId ?? null,
        shipname: self.shipname ?? null, flag: self.flag ?? null, callsign: self.callsign ?? null, imo: self.imo ?? reg?.imo ?? null,
        vesselClass: latest(combined.vesselClassSc)?.value ?? null, shiptype: latest(combined.shiptypes)?.name ?? null,
        firstSeen: self.transmissionDateFrom ?? null, lastSeen: self.transmissionDateTo ?? null,
        registry: reg ? { flag: reg.flag ?? null, lengthM: reg.lengthM ?? null, tonnageGt: reg.tonnageGt ?? null, builtYear: reg.builtYear ?? null } : null,
        owner: e.registryOwners?.[0]?.name ?? null,
      };
    }, { persist: true }).catch((err) => ({ found: false, error: err.message }));
  }
  return {
    mmsi, kind: mmsiKind(mmsi), flag: flagFromMmsi(mmsi),
    ais: own ? { ...own, typeLabel: aisTypeLabel(own.type) } : null,
    // Renames, new call signs, IMO or type changes we've recorded for this MMSI (newest first).
    changes: identities().vesselChanges(mmsi),
    gfw, gfwEnabled: !!process.env.GFW_TOKEN,
  };
}

// ---------------------------------------------------------------- planetary textures (USGS Astrogeology)
// One whole-body equirectangular image per map layer, for the Atlas view. Cached on disk.
async function planetTexture(map, layer) {
  if (!/^\w+\/\w+$/.test(map) || !/^\w+$/.test(layer)) throw new BadRequest('bad map/layer');
  const file = path.join(CACHE_DIR, `${map.replace(/\//g, '_')}__${layer}.jpg`);
  try { return await fs.readFile(file); } catch { /* not cached */ }
  const url = `https://planetarymaps.usgs.gov/cgi-bin/mapserv?map=/maps/${map}.map&SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap` +
    `&LAYERS=${layer}&STYLES=&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=2048&HEIGHT=1024&FORMAT=image/jpeg`;
  const res = await get(url);
  if (!(res.headers.get('content-type') || '').startsWith('image/')) throw new Error('USGS returned no image');
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(file, buf);
  return buf;
}


// ---------------------------------------------------------------- the Sun (Helioviewer + NOAA SWPC)
// Full-disk images come from Helioviewer (NASA/ESA), which serves SDO, GONG, Hinode and PROBA2 data
// back to 2010 in every channel. Its API sends no CORS headers, so images come through here and are
// kept on disk (a past image never changes). The browser reprojects the disk onto the sphere.
export const SUN_SOURCES = new Set([8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 32, 94, 10001]);
const HV = 'https://api.helioviewer.org/v2';
// Disk radius 480 px in a 1536 px square: the field reaches 1.6 solar radii, enough for the
// bright corona and prominences above the limb (drawn on the image sheet in Globe view).
const SUN_PX = 1536, SUN_R = 480;
const SUN_DIR = path.join(CACHE_DIR, 'sun');
const SUN_KEEP = 120; // ~1.5 MB each
const AU = 1.495978707e11, R_SUN = 6.957e8;

/** The image Helioviewer has closest to `t` (null = now) for one channel. */
export async function sunInfo(source, t) {
  if (!SUN_SOURCES.has(source)) throw new BadRequest('unknown solar source');
  const when = t ?? Date.now();
  const slot = Math.floor(when / (10 * 60_000)) * 10 * 60_000;
  return cached(`sun:${source}:${slot}:${SUN_PX}`, // size in the key: entries made at another size are stale
    t == null ? 10 * 60_000 : 30 * DAY, async () => {
    const d = await (await get(`${HV}/getClosestImage/?date=${new Date(slot).toISOString().slice(0, 19)}Z&sourceId=${source}`)).json();
    if (!d?.date) throw new Error('Helioviewer has no image for this channel');
    const date = d.date.replace(' ', 'T') + 'Z';
    // Apparent solar radius from the spacecraft's distance (falls back to the header's own radius).
    const rsunArcsec = d.dsun ? (Math.asin(R_SUN / d.dsun) * 180 / Math.PI) * 3600 : d.rsun && d.scale ? d.rsun * d.scale : 960;
    const scale = +(rsunArcsec / SUN_R).toFixed(4);
    return { source, name: d.name, date, size: SUN_PX, radius: SUN_R, image: `/api/sun-image?source=${source}&date=${encodeURIComponent(date)}&scale=${scale}&px=${SUN_PX}` };
  }, { persist: t != null });
}

/** A full-disk image (north up, disk centered, radius SUN_R px), cached on disk. */
export async function sunImage(source, date, scale) {
  if (!SUN_SOURCES.has(source)) throw new BadRequest('unknown solar source');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(date)) throw new BadRequest('bad date');
  if (!(scale > 0.3 && scale < 10)) throw new BadRequest('bad scale');
  const file = path.join(SUN_DIR, `${source}_${date.replace(/\D/g, '')}_${scale}_${SUN_PX}.png`);
  try { return await fs.readFile(file); } catch { /* not cached */ }
  const res = await get(`${HV}/takeScreenshot/?date=${date}&imageScale=${scale}&layers=%5B${source},1,100%5D` +
    `&x0=0&y0=0&width=${SUN_PX}&height=${SUN_PX}&display=true&watermark=false`, { retry: 1 });
  if (!(res.headers.get('content-type') || '').startsWith('image/')) throw new Error('Helioviewer returned no image');
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(SUN_DIR, { recursive: true });
  await fs.writeFile(file, buf);
  // Keep the newest SUN_KEEP images.
  const files = await Promise.all((await fs.readdir(SUN_DIR)).map(async (f) => ({ f, t: (await fs.stat(path.join(SUN_DIR, f))).mtimeMs })));
  for (const { f } of files.sort((a, b) => b.t - a.t).slice(SUN_KEEP)) await fs.rm(path.join(SUN_DIR, f), { force: true });
  return buf;
}

/** Long-wave GOES X-ray flux (W/m²) → flare class, e.g. 3.4e-6 → "C3.4". */
export function flareClass(flux) {
  if (!(flux > 0)) return null;
  const classes = [['X', 1e-4], ['M', 1e-5], ['C', 1e-6], ['B', 1e-7], ['A', 1e-8]];
  const [c, base] = classes.find(([, b]) => flux >= b) ?? classes[classes.length - 1];
  return `${c}${(flux / base).toFixed(1)}`;
}

/**
 * Where a sunspot group is at time `t`, from NOAA's position at `t0` (Stonyhurst: longitude 0 faces
 * Earth, west positive). Differential rotation (Snodgrass), minus Earth's orbital motion.
 */
export function rotateRegion(lat, lon, t0, t) {
  const s2 = Math.sin((lat * Math.PI) / 180) ** 2;
  const rate = 14.713 - 2.396 * s2 - 1.787 * s2 * s2 - 0.9856; // ° per day, as seen from Earth
  return lon + (rate * (t - t0)) / DAY;
}

/** Active regions (NOAA, archived daily), GOES X-ray class and F10.7 radio flux at `t` (null = now). */
export async function sunNow(t) {
  const now = Date.now(), when = t ?? now;
  const regions = await cached('swpc:regions', 3 * H, async () => {
    const rows = await (await get('https://services.swpc.noaa.gov/json/solar_regions.json')).json();
    // NOAA keeps ~30 days; archive each day's list.
    const byDay = new Map();
    for (const r of rows) (byDay.get(r.observed_date) ?? byDay.set(r.observed_date, []).get(r.observed_date)).push(r);
    for (const [day, list] of byDay) { const t0 = Date.parse(`${day}T00:00:00Z`); if (!store().has('swpc:regions', t0)) store().put('swpc:regions', t0, list); }
    return rows;
  });
  const f107 = await cached('swpc:f107', 6 * H, async () => {
    const rows = await (await get('https://services.swpc.noaa.gov/json/f107_cm_flux.json')).json();
    const series = rows.filter((r) => r.flux > 0).map((r) => [Date.parse(r.time_tag + 'Z'), +r.flux]).sort((a, b) => a[0] - b[0]); // NOAA lists newest first
    store().putSeries('swpc:f107', series);
    return series;
  });
  // Regions: the newest daily list at or before `when` (live file first, then the archive).
  const day0 = Math.floor(when / DAY) * DAY;
  let list = null, listT = null;
  for (let d = day0; d >= day0 - 2 * DAY && !list; d -= DAY) {
    const iso = new Date(d).toISOString().slice(0, 10);
    const fromFile = regions.filter((r) => r.observed_date === iso);
    if (fromFile.length) { list = fromFile; listT = d; }
    else { const a = store().atOrBefore('swpc:regions', d, 0); if (a) { list = a.value; listT = a.t; } }
  }
  const out = {
    regions: (list ?? []).filter((r) => r.latitude != null && r.longitude != null).map((r) => ({
      region: r.region, lat: r.latitude,
      // NOAA's longitude is east-positive; Stonyhurst is west-positive.
      lon: +rotateRegion(r.latitude, -r.longitude, listT, when).toFixed(1),
      area: r.area, spots: r.number_spots, spotClass: r.spot_class, magClass: r.mag_class,
      prob: { c: r.c_flare_probability, m: r.m_flare_probability, x: r.x_flare_probability },
      flares: { c: r.c_xray_events, m: r.m_xray_events, x: r.x_xray_events },
    })),
    regionsDate: listT ? new Date(listT).toISOString().slice(0, 10) : null,
    xray: null, f107: null,
  };
  // X-ray: live from the space weather loader, past from its archive.
  const xr = t == null ? (await cached('swpc', 5 * 60_000, loadSpaceWeather)).xray : store().series('swpc:xray', when - 2 * H, when);
  const lastX = xr.filter((r) => r[0] <= when).at(-1);
  if (lastX && when - lastX[0] < 2 * H) out.xray = { t: lastX[0], flux: lastX[1], class: flareClass(lastX[1]) };
  const fs107 = (t == null ? f107 : store().series('swpc:f107', when - 3 * DAY, when)).filter((r) => r[0] <= when).at(-1);
  if (fs107 && when - fs107[0] < 3 * DAY) out.f107 = { t: fs107[0], flux: fs107[1] };
  return out;
}


/** For the Sun's charts: sunspot numbers by month since 1749 with NOAA's forecast, and a week of X-rays and flares up to `t`. */
export async function sunHistory(t) {
  const j = async (u) => (await get(`https://services.swpc.noaa.gov/json/${u}`)).json(), to = t ?? Date.now(), from = to - 7 * DAY;
  const at = (tag) => Date.parse(`${tag}-01T00:00:00Z`), ok = (v) => (v == null || v < 0 ? null : +v); // -1 = not known (yet)
  const cycle = await cached('sun-cycle', DAY, async () => {
    const [seen, next] = await Promise.all([j('solar-cycle/observed-solar-cycle-indices.json'), j('solar-cycle/predicted-solar-cycle.json')]);
    const spots = seen.map((r) => [at(r['time-tag']), ok(r.ssn), ok(r.smoothed_ssn)]).filter((r) => r[1] != null);
    if (spots.length < 3000) throw new Error('the sunspot list came back short');
    return { spots, ahead: next.map((r) => [at(r['time-tag']), r.predicted_ssn, r.low_ssn, r.high_ssn]).filter((r) => r.every((v) => v != null)) };
  }, { persist: true });
  let xray = [], flares = [];
  if (Date.now() - to < 7 * DAY) { // NOAA keeps a week; older weeks come from the archive
    const [x, f] = await Promise.all([cached('swpc', 5 * 60_000, loadSpaceWeather).catch(() => null), cached('swpc:flares', 10 * 60_000, async () => {
      const rows = (await j('goes/primary/xray-flares-7-day.json')).filter((r) => r.max_time && r.max_xrlong > 0).map((r) => [Date.parse(r.max_time), r.max_xrlong]);
      store().putSeries('swpc:flares', rows);
      return rows;
    }).catch(() => null)]);
    if (t == null) { xray = x?.xray ?? []; flares = f ?? []; }
  }
  if (!xray.length) xray = store().series('swpc:xray', from, to);
  if (!flares.length) flares = store().series('swpc:flares', from, to);
  const inside = (rows) => rows.filter((r) => r[0] >= from && r[0] <= to);
  return { ...cycle, xray: inside(xray), flares: inside(flares), to };
}

// ---------------------------------------------------------------- spacecraft over other worlds (JPL Horizons)
// For each world: its Horizons id. Which spacecraft were there at a given time comes from the
// mission catalog (shared/missions.mjs); the Sun and the Moon add fixed viewpoints. Horizons gives
// the point under each spacecraft ("observer sub-longitude/latitude") and its distance; we ask for
// a two-hour window so the browser can draw the ground track.
export const BODY_CRAFT = {
  sun: { target: '10', relativeTo: '399', fixed: [
    ['399', 'Earth', 'Our viewpoint: longitude 0 on the Sun map. SDO and SOHO see the Sun from here too.'],
    ['-136395', 'SDO', 'Solar Dynamics Observatory (NASA), geosynchronous orbit: the AIA and HMI images.'],
    ['-21', 'SOHO', 'ESA/NASA, at the L1 point 1.5 million km sunward: LASCO coronagraphs.'],
    ['-234', 'STEREO-A', 'NASA: sees the Sun from a different angle as it drifts ahead of Earth.'],
    ['-96', 'Parker Solar Probe', 'NASA: dives through the corona, closest of any spacecraft.'],
    ['-144', 'Solar Orbiter', 'ESA/NASA: close-up imaging and, from 2025, views of the poles.'],
  ] },
  mercury: { target: '199' }, venus: { target: '299' },
  moon: { target: '301', fixed: [['399', 'Earth', 'The point facing Earth (the Moon keeps one side toward us).']] },
  mars: { target: '499' }, phobos: { target: '401' }, deimos: { target: '402' }, ceres: { target: '1;' }, vesta: { target: '4;' },
  jupiter: { target: '599' }, saturn: { target: '699' }, uranus: { target: '799' }, neptune: { target: '899' }, io: { target: '501' }, europa: { target: '502' }, ganymede: { target: '503' }, callisto: { target: '504' },
  titan: { target: '606' }, enceladus: { target: '602' }, mimas: { target: '601' },
  tethys: { target: '603' }, dione: { target: '604' }, rhea: { target: '605' }, iapetus: { target: '608' }, phoebe: { target: '609' }, triton: { target: '801' },
  pluto: { target: '999' }, charon: { target: '901' },
};
/** Spacecraft to ask Horizons about for a world at time t: [horizons id, name, note, mission id?, period kind?]. */
export function craftList(bodyId, t) {
  const cfg = BODY_CRAFT[bodyId];
  const fromCatalog = presentAt(bodyId, t).filter(({ mission }) => mission.horizons)
    .map(({ mission: m, period }) => [m.horizons, m.name, m.note, m.id, period.kind]);
  return [...(cfg.fixed ?? []), ...fromCatalog];
}
const AU_KM = 149597870.7;
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const lon180 = (x) => ((((x + 180) % 360) + 360) % 360) - 180;

/** Radius (km) of an ellipsoid with equatorial radius a and polar radius c at latitude lat°. */
const ellipsoidRadius = (a, c, lat) => { const r = (lat * Math.PI) / 180; return 1 / Math.sqrt((Math.cos(r) / a) ** 2 + (Math.sin(r) / c) ** 2); };

/**
 * Parse a Horizons observer table of quantities 14 (sub-observer lon/lat) and 20 (range) in CSV.
 * Longitudes come back east-positive whatever the body's own convention. Tables that also have quantity 15
 * (the point beneath the sun) give `sun`: [time, longitude, the sun's angle above the equator, 0].
 */
export function parseHorizons(text) {
  const soe = text.indexOf('$$SOE'), eoe = text.indexOf('$$EOE');
  if (soe < 0 || eoe < 0) {
    const why = /No ephemeris[^\n]*|Cannot [^\n]*|No such[^\n]*|Unknown[^\n]*/i.exec(text)?.[0];
    return { error: (why ?? 'no ephemeris').trim().replace(/\s+/g, ' ') };
  }
  const west = /Target pole\/equ\s*:\s*\S+\s*\{West-longitude positive\}/.test(text);
  const radii = /Target radii\s*:\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*km/.exec(text);
  // Horizons gives latitudes square to the surface; on a planet as flattened as Jupiter those run up to
  // 3.8° from the angle at the center, which our maps use.
  const squash = radii && +radii[3] / +radii[1] < 0.98 ? (+radii[3] / +radii[1]) ** 2 : 1;
  const radiusKm = radii ? (+radii[1] + +radii[2] + +radii[3]) / 3 : null;
  // The sun's own latitude (its angle above the equator) is wanted, not the slope of the ground beneath it: 26.7° at Saturn, not 31.8°.
  const f2 = radii ? (+radii[3] / +radii[1]) ** 2 : 1, steep = (lat) => (Math.atan(f2 * Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI;
  const track = [], sun = [];
  for (const line of text.slice(soe + 5, eoe).trim().split('\n')) {
    const c = line.split(',').map((s) => s.trim());
    const m = /^(\d{4})-(\w{3})-(\d\d) (\d\d):(\d\d)/.exec(c[0]);
    if (!m || c.length < 6) continue;
    const t = Date.UTC(+m[1], MONTHS[m[2]], +m[3], +m[4], +m[5]);
    const withSun = c.length >= 10;
    const lon = +c[3], lat = +c[4], km = +c[withSun ? 7 : 5] * AU_KM;
    if (![lon, lat, km].every(Number.isFinite)) continue;
    let e = west ? -lon : lon, la = lat;
    // An observer on the ground (a lander, or a rover below the datum) is inside the reference
    // ellipsoid, and Horizons then reports the point on the far side: flip it back.
    if (radii && km < ellipsoidRadius(+radii[1], +radii[3], lat) + 0.5) { e += 180; la = -lat; }
    if (squash !== 1) la = (Math.atan(squash * Math.tan((la * Math.PI) / 180)) * 180) / Math.PI;
    track.push([t, +lon180(e).toFixed(3), +la.toFixed(3), Math.max(0, Math.round(km - (radiusKm ?? 0)))]);
    if (withSun) sun.push([t, +lon180(west ? -c[5] : +c[5]).toFixed(3), +(steep(+c[6])).toFixed(3), 0]);
  }
  return { radiusKm, track, ...(sun.length ? { sun } : {}) };
}

async function horizonsTrack(target, craft, from, to, stepMin, quantities = '14,20') {
  const fmt = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  const q = new URLSearchParams({
    format: 'text', COMMAND: `'${target}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'",
    CENTER: `'@${craft}'`, START_TIME: `'${fmt(from)}'`, STOP_TIME: `'${fmt(to)}'`, STEP_SIZE: `'${stepMin} m'`,
    QUANTITIES: `'${quantities}'`, CSV_FORMAT: "'YES'",
  });
  const ask = () => get(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`);
  // JPL turns requests away (503, 502, or no answer) for a moment when it's busy: wait, then ask once more.
  const res = await ask().catch(async (e) => {
    if (/HTTP 4/.test(e.message)) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return ask();
  });
  return parseHorizons(await res.text());
}

/** Moons drawn around their planet: [Horizons id, name, note]. Nereid is left out: its orbit is far from round. */
export const MOONS = {
  mars: [['401', 'Phobos', 'Circles Mars three times a day, slowly spiraling in'], ['402', 'Deimos', 'Small and smooth, slowly drifting away']],
  jupiter: [['501', 'Io', 'Covered in volcanoes'], ['502', 'Europa', 'An ocean under ice'], ['503', 'Ganymede', 'The largest moon there is'], ['504', 'Callisto', 'Ancient and cratered']],
  saturn: [['601', 'Mimas', 'One huge crater'], ['602', 'Enceladus', 'Sprays water into space, feeding the E ring'], ['603', 'Tethys', 'Almost pure ice'], ['604', 'Dione', 'Bright ice cliffs'],
    ['605', 'Rhea', 'Saturn’s second-largest moon'], ['606', 'Titan', 'Thick air, methane lakes and rain'], ['608', 'Iapetus', 'Half dark, half bright, on a tilted orbit']],
  uranus: [['705', 'Miranda', 'Cliffs up to 20 km high'], ['701', 'Ariel', 'The brightest, with wide canyons'], ['702', 'Umbriel', 'The darkest of the five'], ['703', 'Titania', 'Uranus’s largest moon'], ['704', 'Oberon', 'The farthest out of the five']],
  neptune: [['808', 'Proteus', 'Dark and lumpy'], ['801', 'Triton', 'Orbits backward: probably captured from the Kuiper belt. Nitrogen geysers']],
};
const MOON_SLOT = 6 * H;
/** Where a planet's moons and the sun are over a 6-hour stretch, every 15 minutes: one stretch serves everyone looking at it. */
export async function moonsFor(bodyId, t) {
  const list = Object.hasOwn(MOONS, bodyId) ? MOONS[bodyId] : null;
  if (!list) throw new BadRequest('no moons for this body');
  const slot = Math.floor((t ?? Date.now()) / MOON_SLOT) * MOON_SLOT;
  return cached(`moons2:${bodyId}:${slot}`, 30 * DAY, async () => {
    const found = [];
    for (let i = 0; i < list.length; i += 2) { // two at a time, as below
      found.push(...await Promise.all(list.slice(i, i + 2).map(([id]) => horizonsTrack(BODY_CRAFT[bodyId].target, id, slot, slot + MOON_SLOT, 15, '14,15,20'))));
    }
    const bad = found.find((f) => f.error || !f.track.length || !f.sun);
    if (bad) throw new Error(`JPL Horizons: ${bad.error ?? 'no positions'}`); // not kept, so it is asked again
    return {
      body: bodyId, from: slot, to: slot + MOON_SLOT, sun: found[0].sun,
      moons: list.map(([, name, note], i) => ({ name, note, track: found[i].track.map(([tt, lon, lat, alt]) => [tt, lon, lat, Math.round(alt + found[i].radiusKm)]) })),
    };
  }, { persist: t != null });
}

/**
 * A rover's drive history from NASA's public MMGIS waypoint files: [time, lon, lat, km driven].
 * Waypoints carry the sol; we place each at the middle of that sol.
 */
export const TRAVERSE_URL = {
  MSL: 'https://mars.nasa.gov/mmgis-maps/MSL/Layers/json/MSL_waypoints.json',
  M20: 'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json',
};
export function parseWaypoints(rover, geo) {
  const rows = [];
  for (const f of geo?.features ?? []) {
    const p = f.properties ?? {};
    const [lon, lat] = f.geometry?.coordinates ?? [p.lon, p.lat];
    if (![p.sol, lon, lat].every(Number.isFinite)) continue;
    const km = Number.isFinite(p.dist_km) ? p.dist_km : Number.isFinite(p.dist_total_m) ? p.dist_total_m / 1000 : null;
    rows.push([SOL0[rover] + (p.sol + 0.5) * SOL_MS, +lon.toFixed(5), +lat.toFixed(5), km == null ? null : +km.toFixed(3)]);
  }
  return rows.sort((a, b) => a[0] - b[0]);
}
/** Curiosity's daily weather, from the feed behind its public weather page: [noon that day, low and high air temperature in °C, pressure in Pa], oldest first. */
export const ROVER_WEATHER_URL = 'https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json';
export function parseRoverWeather(feed) {
  const num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
  const rows = [];
  for (const s of feed?.soles ?? []) {
    const t = Date.parse(`${s.terrestrial_date}T12:00:00Z`), low = num(s.min_temp), high = num(s.max_temp), pa = num(s.pressure);
    if (Number.isFinite(t) && (low != null || high != null || pa != null)) rows.push([t, low, high, pa]);
  }
  if (!rows.length) throw new Error('Curiosity weather: no readings in the answer');
  return rows.sort((a, b) => a[0] - b[0]);
}
const roverWeather = () => cached('mars-weather', DAY, async () => ({ rows: parseRoverWeather(await (await get(ROVER_WEATHER_URL)).json()) }), { persist: true });
async function traverse(rover) {
  if (!TRAVERSE_URL[rover]) throw new BadRequest('unknown rover');
  return cached(`traverse:${rover}`, DAY, async () => ({ rover, rows: parseWaypoints(rover, await (await get(TRAVERSE_URL[rover])).json()) }), { persist: true });
}

/**
 * Spacecraft sub-points over a world around `t` (null = now): ±1 h track every 4 min. Past moments
 * are kept in the store for good (the kv table is never trimmed), so history only costs Horizons once.
 */
export async function craftFor(bodyId, t) {
  const cfg = BODY_CRAFT[bodyId];
  if (!cfg) throw new BadRequest('unknown body');
  const when = t ?? Date.now();
  const slot = Math.floor(when / (10 * 60_000)) * 10 * 60_000;
  return cached(`craft:${bodyId}:${slot}`, t == null ? 10 * 60_000 : 30 * DAY, async () => {
    // Two at a time: Horizons is a shared public service.
    const results = [];
    const list = craftList(bodyId, slot);
    for (let i = 0; i < list.length; i += 2) {
      results.push(...await Promise.all(list.slice(i, i + 2).map(([id]) =>
        horizonsTrack(cfg.target, id, slot - H, slot + H, 4).catch((e) => ({ error: e.message })))));
    }
    const craft = list.map(([id, name, note, mission, period], i) => ({ id, name, note, ...(mission ? { mission, period } : {}), ...results[i] }));
    // The Sun map's longitude 0 faces Earth: make positions relative to Earth's sub-point.
    if (cfg.relativeTo) {
      const ref = craft.find((c) => c.id === cfg.relativeTo);
      const refLon = new Map((ref?.track ?? []).map(([tt, lon]) => [tt, lon]));
      for (const c of craft) c.track = c.track?.filter(([tt]) => refLon.has(tt)).map(([tt, lon, lat, alt]) => [tt, +lon180(lon - refLon.get(tt)).toFixed(3), lat, alt]);
    }
    return { body: bodyId, at: slot, craft };
  }, { persist: t != null });
}


// ---------------------------------------------------------------- marine life
/** GBIF refuses parallel requests, so they go one at a time, and a 429 waits before trying again. */
let gbifGapMs = 400;
export const setGbifGap = (ms) => { gbifGapMs = ms; };
async function gbifJson(url) {
  for (let tries = 0; ; tries++) {
    const res = await upstream(url, { headers: { 'User-Agent': UA } });
    if (res.ok) {
      const body = await res.json();
      await new Promise((r) => setTimeout(r, gbifGapMs));
      return body;
    }
    if (res.status !== 429 || tries >= 4) throw new Error(`${url} -> HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, gbifGapMs * 10 * 2 ** tries));
  }
}
/** Tagged animals: finished or slowly updated archives, each fetched whole and kept in the store. */
const TAG_SOURCES = {
  topp: { days: 365, load: async () => parseTags(await (await get(TOPP_URL)).text()) },
  deltatrack: { days: 90, load: async () => parseGulls(zipEntry(Buffer.from(await (await get(GULLS_URL)).arrayBuffer()), 'occurrence.txt')) },
  vultures: { days: 90, load: () => loadVultures(gbifJson) },
};
const tagFailed = new Map(); // source → when it last failed; tried again after an hour
const tagSource = (id) => cached(`tags:${id}`, TAG_SOURCES[id].days * DAY, async () => {
  if (Date.now() - (tagFailed.get(id) ?? 0) < H) throw new Error(`${id}: failed less than an hour ago`);
  try {
    const animals = await TAG_SOURCES[id].load();
    if (!animals.length) throw new Error(`no tag tracks from ${id}`);
    cache.delete('coverage'); // its dates are about to change
    return { animals };
  } catch (e) {
    tagFailed.set(id, Date.now());
    console.warn('tags:', e.message);
    throw e;
  }
}, { persist: true });
/** What a source has saved, however old, without waiting for a download. */
const savedTags = (id) => (cache.get(`tags:${id}`)?.value ?? store().kvGet(`tags:${id}`)?.value)?.animals;
/**
 * All sources together. The first download of the newer ones takes a few minutes, so whatever isn't
 * here yet is listed in `missing` and the app asks again.
 */
async function tagTracks() {
  const animals = [], missing = [];
  let error;
  for (const id of Object.keys(TAG_SOURCES)) {
    const loading = tagSource(id).then((v) => v.animals, (e) => { error ??= e; });
    const got = (id === 'topp' ? await loading : null) ?? savedTags(id);
    if (got) animals.push(...got); else missing.push(id);
  }
  if (!animals.length && error) throw error;
  return { animals, missing };
}

/** iNaturalist asks for about one request a second; all sightings requests share this queue. */
let inatQueue = Promise.resolve();
let inatGapMs = 1000;
export const setInatGap = (ms) => { inatGapMs = ms; };
function inatGet(url) {
  const run = inatQueue.then(() => get(url)).then((r) => r.json());
  inatQueue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, inatGapMs)));
  return run;
}
const INAT_MAX_PAGES = 25;
/** Whale/dolphin or shark sightings in the two weeks up to `t` (null = now). */
async function sightings(kind, t) {
  if (!Object.hasOwn(SIGHTING_TAXA, kind)) throw new BadRequest('unknown kind');
  const day = (x) => new Date(x).toISOString().slice(0, 10);
  const end = t ?? Date.now();
  const to = day(end);
  const d = await cached(`inat:${kind}:${t == null ? 'live' : to}`, t == null ? H : 7 * DAY, async () => {
    const rows = [];
    let below = null, total = 0, truncated = true;
    for (let page = 0; page < INAT_MAX_PAGES; page++) {
      const j = await inatGet(inatUrl(kind, day(end - SIGHTING_DAYS * DAY), to, below));
      if (!page) total = j.total_results ?? 0;
      rows.push(...parseSightings(j.results));
      if ((j.results?.length ?? 0) < 200) { truncated = false; break; }
      below = j.results[j.results.length - 1].id;
    }
    return { rows, total, truncated };
  }, { persist: true });
  return { ...d, rows: d.rows.filter((r) => r[3] <= end && r[3] >= end - SIGHTING_DAYS * DAY) };
}

/** Whale reports: upstream keeps only 7 days, so each day's are merged into the archive for good. */
const loadReports = () => cached('acartia', 15 * 60_000, async () => {
  const list = await (await get(ACARTIA_URL)).json();
  if (!Array.isArray(list)) throw new Error('unexpected reply from Acartia');
  const rows = parseReports(list);
  for (const [d, fresh] of byDay(rows)) store().put('whales:acartia', d, mergeReports(store().nearest('whales:acartia', d, 0)?.value ?? [], fresh));
  return { rows };
});
async function whaleReports(t) {
  if (t == null) return loadReports();
  const rows = [];
  let found = false;
  for (let d = Math.floor((t - REPORT_DAYS * DAY) / DAY) * DAY; d <= t; d += DAY) {
    const s = store().nearest('whales:acartia', d, 0);
    if (s) { found = true; rows.push(...s.value); }
  }
  return found ? { rows: rows.filter((r) => r[3] <= t && r[3] >= t - REPORT_DAYS * DAY), recorded: true } : notRecorded('whale reports', 'whales:acartia');
}

// ---------------------------------------------------------------- admin / management page
const KEY_INFO = [
  { env: ['AISSTREAM_KEY'], service: 'aisstream.io', unlocks: 'Ships layer and ship history', get: 'https://aisstream.io', limit: 'Free; caps not published' },
  { env: ['OPENSKY_CLIENT_ID', 'OPENSKY_CLIENT_SECRET'], service: 'OpenSky Network', unlocks: 'Aircraft every 90 s instead of 15 min', get: 'https://opensky-network.org', limit: '4,000 credits/day (400 without)' },
  { env: ['GFW_TOKEN'], service: 'Global Fishing Watch', unlocks: 'Worldwide vessel traffic incl. open ocean (satellite AIS, ~4 days delayed)', get: 'https://globalfishingwatch.org/our-apis/tokens', limit: '50,000 requests/day; non-commercial only' },
  { env: ['FIRMS_MAP_KEY'], service: 'NASA FIRMS', unlocks: 'Fire history older than 7 days (beyond the archive)', get: 'https://firms.modaps.eosdis.nasa.gov/api/map_key', limit: '5,000 transactions / 10 min' },
];
/** Rough size of a cached value without serializing huge arrays in full. */
function approxBytes(v) {
  if (v == null) return 0;
  if (Buffer.isBuffer(v)) return v.length;
  const big = Array.isArray(v) ? v : Array.isArray(v?.rows) ? v.rows : Array.isArray(v?.sats) ? v.sats : null;
  if (big && big.length > 200) {
    const sample = JSON.stringify(big.slice(0, 100)).length / 100;
    const rest = Array.isArray(v) ? 0 : JSON.stringify({ ...v, rows: undefined, sats: undefined }).length;
    return Math.round(sample * big.length + rest);
  }
  try { return JSON.stringify(v).length; } catch { return 0; }
}
async function diskCache() {
  let files = [];
  try { files = await fs.readdir(CACHE_DIR); } catch { return { dir: CACHE_DIR, files: [], bytes: 0 }; }
  const out = [];
  for (const f of files) {
    try {
      const st = await fs.stat(path.join(CACHE_DIR, f));
      if (!st.isFile()) continue;
      const kind = /^world-status\.db/.test(f) ? 'database' : f.endsWith('.tle') ? 'orbital elements' : /\.(jpg|png)$/.test(f) ? 'planet texture' : 'other';
      out.push({ name: f, kind, bytes: st.size, modified: st.mtimeMs });
    } catch { /* vanished */ }
  }
  return { dir: CACHE_DIR, files: out.sort((a, b) => b.bytes - a.bytes), bytes: out.reduce((a, f) => a + f.bytes, 0) };
}
async function adminStatus() {
  const mem = process.memoryUsage();
  const db = store().stats();
  const tiers = {};
  for (const r of db.snapshots) tiers[r.tier] = (tiers[r.tier] ?? 0) + r.bytes;
  return {
    server: {
      startedAt: STARTED, uptimeS: Math.round((Date.now() - STARTED) / 1000), node: process.version, pid: process.pid,
      host: HOST, port: PORT, platform: `${os.type()} ${os.release()}`,
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      recorder: recorderOn, aircraftRefreshS: AIRCRAFT_TTL / 1000,
    },
    // Only whether each key is set — values never leave the relay.
    keys: KEY_INFO.map((k) => ({ ...k, configured: k.env.every((e) => !!process.env[e]) })),
    services: usage().snapshot(),
    ais: { ...aisState, vessels: ships.size, identities: vessels().size },
    identities: identities().counts(),
    storage: {
      db: { ...db, tiers },
      disk: await diskCache(),
      memory: {
        entries: [...cache.entries()].map(([key, v]) => ({ key, ageS: v.at ? Math.round((Date.now() - v.at) / 1000) : null, bytes: approxBytes(v.value), pending: !!v.pending }))
          .sort((a, b) => b.bytes - a.bytes),
        tiles: { count: tileCache.size, bytes: [...tileCache.values()].reduce((a, t) => a + t.buf.length, 0) },
      },
    },
    jobs: RECORDER_JOBS.map((j) => ({ name: j.name, everyMs: j.everyMs, ...jobState.get(j.name), nextRun: jobState.get(j.name)?.lastRun ? jobState.get(j.name).lastRun + j.everyMs : null })),
  };
}
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
/**
 * Admin actions: POST from this machine with an `X-WS-Admin: 1` header. The custom header forces
 * a CORS preflight the relay never approves, so other websites can't trigger these via your browser.
 */
const ADMIN_ACTIONS = {
  prune: async () => ({ removed: store().prune() }),
  'clear-memory': async () => { const n = cache.size; cache.clear(); tileCache.clear(); return { cleared: n }; },
  'run-job': async (q) => {
    const job = RECORDER_JOBS.find((j) => j.name === q.get('name'));
    if (!job) throw new BadRequest('unknown job');
    return runJob(job);
  },
  'flush-usage': async () => { usage().dirty = true; usage().flush(); return { ok: true }; },
};

// ---------------------------------------------------------------- http
function send(res, status, body, maxAge = 0) {
  let data = Buffer.from(JSON.stringify(body));
  // Big lists shrink about tenfold, which matters on a phone.
  const zip = data.length > 20_000 && /\bgzip\b/.test(res.req?.headers['accept-encoding'] ?? '');
  if (zip) data = zlib.gzipSync(data, { level: 4 });
  res.writeHead(status, {
    'Content-Type': 'application/json',
    ...(zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(data);
}

/** Optional ?time=ISO → ms (null when absent). */
function parseTime(q) {
  if (!q.get('time')) return null;
  const t = Date.parse(q.get('time'));
  if (!Number.isFinite(t)) throw new BadRequest('bad time');
  return t;
}

/** Which times each satellite product and each relay archive has data for. */
async function coverage() {
  const gibs = {}, archive = {};
  const products = new Map(Object.keys(GIBS_DATED).flatMap(gibsSources).map((s) => [s[0], s]));
  await Promise.all([...products.values()].map(async ([layer, level]) => {
    // A product whose list can't be read is left out: the app then falls back to asking for yesterday.
    try {
      gibs[layer] = await cached(`gibs-dates:${layer}`, H, async () => {
        const ranges = parseGibsDomain(await (await get(gibsDomainUrl(layer, level))).text());
        if (!ranges.length) throw new Error(`no dates listed for ${layer}`);
        return ranges;
      }, { persist: true });
    } catch (e) { console.warn('coverage:', e.message); }
  }));
  for (const [source, reach] of Object.entries(ARCHIVE_REACH)) archive[source] = archiveRanges(store().times(source), reach);
  archive.tags = tagRanges(Object.keys(TAG_SOURCES).flatMap((id) => savedTags(id) ?? []));
  // With a FIRMS key any day since the first MODIS fires can be asked for.
  if (process.env.FIRMS_MAP_KEY) archive['fires:viirs'] = [[Date.UTC(2000, 10, 1), Date.now()]];
  return { gibs, archive };
}

export const routes = {
  '/api/coverage': async () => [await cached('coverage', 5 * 60_000, coverage), 60],
  '/api/feed': async (q) => {
    const id = q.get('id') ?? '', t = parseTime(q);
    if (!Object.hasOwn(FEEDS, id)) throw new BadRequest('unknown feed');
    return [await feeds.at(id, t), t == null ? 30 : 300];
  },
  '/api/aircraft': async (q) => {
    const t = parseTime(q);
    if (t !== null) return [aircraftAt(t), 300];
    return [await cached('aircraft', AIRCRAFT_TTL, loadAircraft), 15];
  },
  '/api/aurora': async (q) => {
    const t = parseTime(q);
    if (t !== null && Date.now() - t > 45 * 60_000) return [auroraAt(t), 300];
    return [await cached('aurora', 10 * 60_000, loadAurora), 120];
  },
  '/api/store': async () => [store().stats(), 0],
  // PB2002 plate boundaries (Bird 2003, GeoJSON by Ahlenius/Nordpil, ODC-BY): static, ~230 KB, kept.
  '/api/plates': async () => [await cached('plates:pb2002', 365 * DAY, async () =>
    (await get('https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json')).json(), { persist: true }), 86400],
  '/api/gfw': async (q) => [await gfwInfo(q.get('date')), 3600],
  '/api/ship-trail': async (q) => {
    const mmsi = Number(q.get('mmsi')), t = parseTime(q);
    if (!Number.isInteger(mmsi) || mmsi <= 0) throw new BadRequest('bad mmsi');
    return [await cached(`trail:${mmsi}:${t ?? Math.floor(Date.now() / (10 * 60_000))}`, 10 * 60_000, () => shipTrail(mmsi, t)), 60];
  },
  '/api/vessel': async (q) => [await vesselDetails(q.get('mmsi')), 0],
  '/api/aircraft-id': async (q) => {
    const icao = (q.get('icao24') ?? '').toLowerCase();
    if (!/^[0-9a-f]{6}$/.test(icao)) throw new BadRequest('icao24 must be 6 hex digits');
    return [identities().aircraft(icao) ?? { icao24: icao, unknown: true }, 0];
  },
  // Where a flight usually goes and what the aircraft is. Unknown ones are remembered too, so they aren't asked for again and again.
  '/api/flight': async (q) => {
    const icao = (q.get('icao24') ?? '').toLowerCase(), call = (q.get('callsign') ?? '').trim().toUpperCase(), at = [parseFloat(q.get('lon')), parseFloat(q.get('lat'))];
    if (!/^[0-9a-f]{6}$/.test(icao)) throw new BadRequest('icao24 must be 6 hex digits');
    if (call && !CALLSIGN.test(call)) throw new BadRequest('bad callsign');
    const ask = (path, parse) => cached(`adsbdb:${path}`, 6 * H, async () => {
      const r = await upstream(`https://api.adsbdb.com/v0/${path}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
      if (r.status === 404 || r.status === 400) return null;
      if (!r.ok) throw new Error(`adsbdb: HTTP ${r.status}`);
      return parse(await r.json());
    });
    const [route, airframe] = await Promise.all([call ? ask(`callsign/${call}`, parseRoute) : null, ask(`aircraft/${icao}`, parseAirframe)]);
    return [{ icao24: icao, airframe, route, fits: route && at.every(Number.isFinite) ? fits(route, at) : null }, 300];
  },
  '/api/admin': async () => [await adminStatus(), 0],
  '/api/fires': async (q) => {
    const date = q.get('date');
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequest('bad date');
      return [await cached(`fires:day:${date}`, 60 * 60_000, () => loadFiresForDate(date)), 3600];
    }
    const src = FIRE_FEEDS[q.get('source')] ? q.get('source') : 'viirs';
    return [await cached(`fires:${src}`, 30 * 60_000, () => loadFires(src)), 600];
  },
  '/api/satellites': async (q) => {
    const g = SAT_GROUPS.has(q.get('group')) ? q.get('group') : 'visual';
    const t = parseTime(q);
    if (t !== null) { const past = await satsAt(g, t); if (past) return [past, 3600]; }
    return [await cached(`sats:${g}`, 2 * 3600_000, () => loadSats(g)), 3600];
  },
  '/api/ships': async (q) => {
    if (!aisState.enabled && parseTime(q) === null && !ships.size) {
      return [{ error: 'AIS disabled: add AISSTREAM_KEY to .env (free key at aisstream.io)', rows: [] }, 0];
    }
    const t = parseTime(q);
    if (t !== null) return [shipsAt(t), 300];
    if (!aisState.connected && !ships.size) {
      // Feed down or still connecting: a grey note in the panel, not a silent "0 vessels".
      return [{ ...aisState, rows: [], short: aisState.connecting ? 'connecting' : 'feed down',
        unavailable: aisState.error ?? 'Connecting to aisstream…' }, 0];
    }
    // `error` would make the app drop the ships we do have.
    return [{ ...aisState, error: undefined, feedError: aisState.error, count: ships.size, rows: shipsSnapshot() }, 0];
  },
  '/api/wind': async (q) => {
    const level = WIND_LEVELS[q.get('level')] ? q.get('level') : 'surface';
    const t = q.get('time') ? Date.parse(q.get('time')) : Date.now();
    if (!Number.isFinite(t)) throw new BadRequest('bad time');
    // Round so nearby requests share a cache entry.
    const target = Math.round(t / (3 * H)) * 3 * H;
    return [await cached(`wind:${level}:${target}`, 30 * 60_000, () => loadWind(level, target)), 1800];
  },
  '/api/gfs-t2m': async (q) => {
    const t = q.get('time') ? Date.parse(q.get('time')) : Date.now();
    if (!Number.isFinite(t)) throw new BadRequest('bad time');
    const target = Math.round(t / (3 * H)) * 3 * H;
    return [await cached(`t2m:${target}`, 30 * 60_000, () => loadWind('t2m', target)), 1800];
  },
  '/api/ozone': async (q) => {
    const target = Math.round((parseTime(q) ?? Date.now()) / (3 * H)) * 3 * H;
    return [await cached(`ozone:${target}`, 30 * 60_000, () => loadWind('ozone', target)), 1800];
  },
  '/api/asteroids': async (q) => {
    const t = parseTime(q) ?? Date.now();
    if (t < Date.UTC(1900, 0, 10)) return [{ rows: [] }, 3600];
    return [{ rows: await cached(`cad:${new Date(t).toISOString().slice(0, 10)}`, 6 * H, async () => parsePasses(await (await get(passesUrl(t))).json())) }, 3600];
  },
  '/api/spaceweather': async (q) => {
    const t = parseTime(q);
    if (t === null) return [await cached('swpc', 5 * 60_000, loadSpaceWeather), 120];
    // NOAA's files hold 1 day (wind) to 7 days (Kp). Loading them files everything in the archive, which
    // then has at least as much as they do, so any past time is answered from there.
    if (Date.now() - t < 7 * DAY) await cached('swpc', 5 * 60_000, loadSpaceWeather).catch(() => {});
    return [spaceWeatherAt(t), 300];
  },
  '/api/sun': async (q) => { const t = parseTime(q); return [await sunInfo(+q.get('source'), t), t == null ? 300 : 86400]; },
  '/api/sun-now': async (q) => [await sunNow(parseTime(q)), 300],
  '/api/sun-history': async (q) => [await sunHistory(parseTime(q)), 300],
  '/api/moons': async (q) => { const t = parseTime(q); return [await moonsFor(q.get('body') ?? '', t), t == null ? 300 : 86400]; },
  '/api/craft': async (q) => { const t = parseTime(q); return [await craftFor(q.get('body') ?? '', t), t == null ? 300 : 86400]; },
  '/api/tags': async () => { const d = await tagTracks(); return [d, d.missing.length ? 0 : 86400]; },
  '/api/sightings': async (q) => { const t = parseTime(q); return [await sightings(q.get('kind') ?? '', t), t == null ? 300 : 3600]; },
  '/api/whale-reports': async (q) => [await whaleReports(parseTime(q)), 60],
  '/api/traverse': async (q) => [await traverse(q.get('rover') ?? ''), 3600],
  '/api/mars-weather': async () => [await roverWeather(), 3600],
  '/api/volcanoes': async () => [await cached('gvp', 24 * H, loadVolcanoes, { persist: true }), 3600],
  '/api/seaice': async (q) => {
    const d = q.get('date') ? Date.parse(q.get('date')) : null;
    if (d !== null && !Number.isFinite(d)) throw new BadRequest('bad date');
    return [await cached(`seaice:sum:${d}`, 6 * H, () => seaIceSummary(d)), 3600];
  },
  '/api/status': async () => [{
    ais: aisState,
    opensky: process.env.OPENSKY_CLIENT_ID ? 'authenticated' : 'anonymous',
    cache: [...cache.entries()].map(([k, v]) => ({ key: k, ageS: v.at ? Math.round((Date.now() - v.at) / 1000) : null })),
  }, 0],
};

export function createRelay() {
  return http.createServer(handle);
}
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const action = url.pathname.match(/^\/api\/admin\/([\w-]+)$/);
  if (action) {
    if (req.method !== 'POST') return send(res, 405, { error: 'use POST' });
    if (!isLoopback(req) || req.headers['x-ws-admin'] !== '1') return send(res, 403, { error: 'admin actions are only allowed from this machine' });
    const fn = ADMIN_ACTIONS[action[1]];
    if (!fn) return send(res, 404, { error: 'unknown action' });
    try { return send(res, 200, await fn(url.searchParams)); } catch (err) { return send(res, err instanceof BadRequest ? 400 : 500, { error: err.message }); }
  }
  // Global Fishing Watch tiles (token added server-side). Past windows never change: cache for a week.
  const gm = url.pathname.match(/^\/api\/tiles\/gfw\/(\d+)\/(\d+)\/(\d+)\.png$/);
  if (gm) {
    try {
      const t = await gfwTile(gm[1], gm[2], gm[3], url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? '');
      res.writeHead(t.empty ? 204 : 200, { 'Content-Type': t.type, 'Cache-Control': 'public, max-age=604800, immutable', 'Access-Control-Allow-Origin': '*' });
      return res.end(t.buf);
    } catch (err) {
      if (!(err instanceof BadRequest)) console.error(url.pathname, err.message);
      return send(res, err instanceof BadRequest ? 400 : 502, { error: err.message });
    }
  }
  // Binary responses: proxied tiles and planetary textures.
  const tm = url.pathname.match(/^\/api\/tiles\/(\w+)\/(\d+)\/(\d+)\/(\d+)\.png$/);
  const pm = url.pathname === '/api/planet-texture';
  const sm = url.pathname === '/api/sun-image';
  if (tm || pm || sm) {
    try {
      if (tm) {
        if (!TILE_SOURCES[tm[1]]) return send(res, 404, { error: 'unknown tile source' });
        const t = await proxyTile(tm[1], tm[2], tm[3], tm[4]);
        res.writeHead(t.empty ? 204 : 200, { 'Content-Type': t.type, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
        return res.end(t.buf);
      }
      if (sm) {
        const q = url.searchParams;
        const img = await sunImage(+(q.get('source') ?? ''), q.get('date') ?? '', +(q.get('scale') ?? ''));
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' });
        return res.end(img);
      }
      const buf = await planetTexture(url.searchParams.get('map') || '', url.searchParams.get('layer') || '');
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800', 'Access-Control-Allow-Origin': '*' });
      return res.end(buf);
    } catch (err) {
      if (!(err instanceof BadRequest)) console.error(url.pathname, err.message);
      return send(res, err instanceof BadRequest ? 400 : 502, { error: err.message });
    }
  }
  const route = routes[url.pathname];
  if (!route) return send(res, 404, { error: 'not found' });
  try {
    const [body, maxAge] = await route(url.searchParams);
    // "Not available yet" notes (missing key, nothing recorded) must not be cached by the browser,
    // or it keeps showing them after the key is added or the archive fills in.
    send(res, 200, body, body?.unavailable ? 0 : maxAge);
  } catch (err) {
    if (!(err instanceof BadRequest)) console.error(url.pathname, err.message);
    send(res, err instanceof BadRequest ? 400 : 502, { error: err.message });
  }
}

// ---------------------------------------------------------------- recorder
// Background archiving while the relay runs. Everything goes through the same loaders and
// caches the app uses, so it never adds upstream traffic beyond each service's budget:
// aircraft hourly (24 of the 100 daily anonymous OpenSky calls), GFS once per 6-h run, etc.
export const RECORDER_JOBS = [
  { name: 'space weather', everyMs: 30 * 60_000, run: () => cached('swpc', 5 * 60_000, loadSpaceWeather) },
  { name: 'aurora', everyMs: 30 * 60_000, run: () => cached('aurora', 10 * 60_000, loadAurora) },
  { name: 'Baltic ships', everyMs: 60_000, run: () => addFinnishShips() },
  { name: 'ships', everyMs: 30 * 60_000, run: async () => archiveShips() },
  { name: 'aircraft', everyMs: 60 * 60_000, run: () => cached('aircraft', AIRCRAFT_TTL, loadAircraft) },
  { name: 'gfs', everyMs: 3 * H, run: () => recordGfs() },
  { name: 'fires', everyMs: 6 * H, run: () => load7dFires() },
  { name: 'tle', everyMs: 6 * H, run: async () => { for (const g of TLE_ARCHIVED) await cached(`sats:${g}`, 2 * H, () => loadSats(g)); } },
  { name: 'feeds', everyMs: 10 * 60_000, run: () => feeds.record() },
  { name: 'whale reports', everyMs: 6 * H, run: () => loadReports() },
  { name: 'prune', everyMs: H, run: async () => store().prune() },
];
/** name -> { lastRun, lastOk, lastError, durationMs, running, runs } */
export const jobState = new Map();
export async function runJob(job) {
  const st = jobState.get(job.name) ?? { runs: 0 };
  if (st.running) return st;
  st.running = true; st.lastRun = Date.now(); st.runs++;
  jobState.set(job.name, st);
  try {
    await job.run();
    st.lastOk = Date.now();
    st.lastError = null;
  } catch (e) {
    st.lastError = { t: Date.now(), message: e.message };
    console.error(`recorder ${job.name}:`, e.message);
  } finally {
    st.running = false;
    st.durationMs = Date.now() - st.lastRun;
  }
  return st;
}
let recorderOn = false;
export function startRecorder() {
  recorderOn = true;
  setInterval(() => usage().flush(), 60_000).unref();
  for (const job of RECORDER_JOBS) {
    const tick = () => runJob(job);
    setTimeout(tick, 20_000 + Math.random() * 40_000).unref(); // stagger the first pass
    setInterval(tick, job.everyMs).unref();
  }
}

// Start only when run directly (tests import this module).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createRelay().listen(PORT, HOST, () => {
    console.log(`world-status relay on http://${HOST}:${PORT}  (management page: /admin.html in the app)`);
    console.log(`  OpenSky: ${process.env.OPENSKY_CLIENT_ID ? 'authenticated (refresh every 90 s)' : 'anonymous (refresh every 15 min to stay inside 100 calls/day)'}`);
    console.log(`  AIS:     ${process.env.AISSTREAM_KEY ? 'enabled' : 'disabled (set AISSTREAM_KEY)'}`);
    console.log(`  Ships:   ${restoreShips()} restored from the archive`);
    startAis();
    // Flush identity data and usage counters before the process goes away (Ctrl+C, restarts).
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.once(sig, () => { try { vessels().flush(); usage().flush(); } catch (e) { console.error('flush on exit:', e.message); } process.exit(0); });
    }
    if (process.env.WS_RECORD !== '0') {
      startRecorder();
      console.log(`  Archive: ${store().file} (WS_RECORD=0 to disable)`);
    }
  });
}
