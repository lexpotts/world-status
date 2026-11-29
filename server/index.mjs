// World Status data relay.
// Proxies and caches upstream feeds that either block browser CORS, have tight
// rate limits, or (AIS) need a long-lived socket. Run with: node server/index.mjs
import http from 'node:http';
import { decodeGrib2 } from './grib2.mjs';

const PORT = Number(process.env.RELAY_PORT || 8787);
const UA = 'world-status/0.1 (personal dashboard)';

/** Tiny TTL cache keyed by string; dedupes concurrent fetches. */
const cache = new Map();
async function cached(key, ttlMs, loader) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && hit.value !== undefined && now - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = loader()
    .then((value) => {
      cache.set(key, { value, at: Date.now() });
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

async function get(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res;
}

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
  const res = await fetch(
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

const AIRCRAFT_TTL = process.env.OPENSKY_CLIENT_ID ? 20_000 : 120_000;
async function loadAircraft() {
  const res = await get('https://opensky-network.org/api/states/all', { headers: await openskyAuthHeader() });
  const j = await res.json();
  // Compact rows: [icao24, callsign, country, lon, lat, altM, onGround, velMs, track, vRate, squawk]
  const rows = [];
  for (const s of j.states || []) {
    if (s[5] == null || s[6] == null) continue;
    rows.push([s[0], (s[1] || '').trim(), s[2], s[5], s[6], s[13] ?? s[7], s[8], s[9], s[10], s[11], s[14]]);
  }
  return { time: j.time, count: rows.length, rows };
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
async function loadFiresForDate(date) {
  const ageDays = (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(date)) / 86400_000;
  if (ageDays < 0) throw new Error('date is in the future');
  if (ageDays <= 6) {
    const all = await cached('fires:7d', 60 * 60_000, async () => parseFiresCsv(await (await get(FIRE_7D)).text()));
    const rows = all.filter((r) => r[5].startsWith(date));
    return { source: 'viirs-7d', date, count: rows.length, rows };
  }
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return { unavailable: 'Fire history beyond 7 days needs FIRMS_MAP_KEY in .env (free at firms.modaps.eosdis.nasa.gov/api/map_key).', rows: [] };
  // NRT covers roughly the last 2 months; standard-processing (SP) archives go back to 2000.
  for (const product of ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA20_SP', 'VIIRS_SNPP_SP', 'MODIS_SP']) {
    const res = await fetch(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${product}/world/1/${date}`, { headers: { 'User-Agent': UA } });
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
function parseFiresCsv(text) {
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
const SAT_GROUPS = new Set(['stations', 'visual', 'active', 'starlink', 'gps-ops', 'weather', 'geo', 'science', 'last-30-days']);
async function loadSats(group) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=tle`;
  const text = await (await get(url)).text();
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
let aisState = { enabled: !!process.env.AISSTREAM_KEY, connected: false, error: null, messages: 0 };

function startAis() {
  if (!process.env.AISSTREAM_KEY) return;
  const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
  ws.binaryType = 'arraybuffer';
  const dec = new TextDecoder();
  ws.onopen = () => {
    aisState.connected = true;
    aisState.error = null;
    ws.send(JSON.stringify({
      APIKey: process.env.AISSTREAM_KEY,
      BoundingBoxes: [[[-90, -180], [90, 180]]],
      FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ShipStaticData'],
    }));
  };
  ws.onmessage = (ev) => {
    try {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : dec.decode(ev.data));
      if (m.error) { aisState.error = m.error; return; }
      const md = m.MetaData;
      if (!md) return;
      aisState.messages++;
      const prev = ships.get(md.MMSI);
      if (m.MessageType === 'ShipStaticData') {
        const s = m.Message.ShipStaticData;
        if (prev) { prev[5] = (s.Name || prev[5]).trim(); prev[7] = s.Type; }
        return;
      }
      const p = m.Message.PositionReport || m.Message.StandardClassBPositionReport;
      if (!p || Math.abs(md.latitude) > 90) return;
      ships.set(md.MMSI, [
        +md.longitude.toFixed(5), +md.latitude.toFixed(5), p.Sog, p.Cog,
        p.TrueHeading === 511 ? p.Cog : p.TrueHeading,
        (md.ShipName || prev?.[5] || '').trim(), Date.now(), prev?.[7] ?? null,
      ]);
    } catch { /* ignore malformed frames */ }
  };
  ws.onerror = (e) => { aisState.error = String(e.message || 'socket error'); };
  ws.onclose = () => {
    aisState.connected = false;
    setTimeout(startAis, 10_000);
  };
}
// Drop vessels not heard from in 2 hours.
setInterval(() => {
  const cutoff = Date.now() - 2 * 3600_000;
  for (const [k, v] of ships) if (v[6] < cutoff) ships.delete(k);
}, 60_000);


// ---------------------------------------------------------------- wind (GFS)
// NOAA NOMADS grib filter: 1° global u/v wind, ~150 KB per level. GFS runs every
// 6 h and is published ~3.5–5 h later; we pick the newest run that exists and
// the forecast hour (3-hourly) closest to the requested time.
const WIND_LEVELS = {
  surface: 'lev_10_m_above_ground',
  '850': 'lev_850_mb',
  '500': 'lev_500_mb',
  '250': 'lev_250_mb',
};
const H = 3600_000;
async function fetchGfs(cycle, fh, levelKey) {
  const d = new Date(cycle);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const f = String(fh).padStart(3, '0');
  const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos` +
    `&file=gfs.t${hh}z.pgrb2.1p00.f${f}&var_UGRD=on&var_VGRD=on&${WIND_LEVELS[levelKey]}=on`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.toString('latin1', 0, 4) !== 'GRIB') return null;
  const msgs = decodeGrib2(buf);
  const u = msgs.find((m) => m.parameter === 2), v = msgs.find((m) => m.parameter === 3);
  if (!u || !v) return null;
  const q = (a) => Array.from(a, (x) => Math.round(x * 10));
  return {
    level: levelKey, refTime: u.refTime, validTime: u.refTime + fh * H, forecastHour: fh,
    nx: u.ni, ny: u.nj, lo1: u.lo1, la1: u.la1, dx: u.di, dy: u.dj, scale: 0.1,
    u: q(u.values), v: q(v.values),
  };
}
async function loadWind(levelKey, target) {
  let cycle = Math.floor(target / (6 * H)) * (6 * H);
  for (let tries = 0; tries < 8; tries++, cycle -= 6 * H) {
    if (cycle > Date.now()) continue;
    const fh = Math.max(0, Math.min(384, Math.round((target - cycle) / (3 * H)) * 3));
    const grid = await cached(`gfs:${levelKey}:${cycle}:${fh}`, 24 * H, async () => {
      const g = await fetchGfs(cycle, fh, levelKey);
      if (!g) throw new Error('not published');
      return g;
    }).catch(() => null);
    if (grid) return grid;
  }
  throw new Error('no GFS run found for that time (NOMADS keeps ~10 days)');
}

// ---------------------------------------------------------------- http
function send(res, status, body, maxAge = 0) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(data);
}

const routes = {
  '/api/aircraft': async () => [await cached('aircraft', AIRCRAFT_TTL, loadAircraft), 15],
  '/api/fires': async (q) => {
    const date = q.get('date');
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('bad date');
      return [await cached(`fires:day:${date}`, 60 * 60_000, () => loadFiresForDate(date)), 3600];
    }
    const src = FIRE_FEEDS[q.get('source')] ? q.get('source') : 'viirs';
    return [await cached(`fires:${src}`, 30 * 60_000, () => loadFires(src)), 600];
  },
  '/api/satellites': async (q) => {
    const g = SAT_GROUPS.has(q.get('group')) ? q.get('group') : 'visual';
    return [await cached(`sats:${g}`, 2 * 3600_000, () => loadSats(g)), 3600];
  },
  '/api/ships': async () => {
    if (!aisState.enabled) {
      return [{ error: 'AIS disabled: add AISSTREAM_KEY to .env (free key at aisstream.io)', rows: [] }, 0];
    }
    return [{ ...aisState, count: ships.size, rows: [...ships.entries()].map(([k, v]) => [k, ...v]) }, 0];
  },
  '/api/wind': async (q) => {
    const level = WIND_LEVELS[q.get('level')] ? q.get('level') : 'surface';
    const t = q.get('time') ? Date.parse(q.get('time')) : Date.now();
    if (!Number.isFinite(t)) throw new Error('bad time');
    // Round so nearby requests share a cache entry.
    const target = Math.round(t / (3 * H)) * 3 * H;
    return [await cached(`wind:${level}:${target}`, 30 * 60_000, () => loadWind(level, target)), 1800];
  },
  '/api/status': async () => [{
    ais: aisState,
    opensky: process.env.OPENSKY_CLIENT_ID ? 'authenticated' : 'anonymous',
    cache: [...cache.entries()].map(([k, v]) => ({ key: k, ageS: v.at ? Math.round((Date.now() - v.at) / 1000) : null })),
  }, 0],
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const route = routes[url.pathname];
  if (!route) return send(res, 404, { error: 'not found' });
  try {
    const [body, maxAge] = await route(url.searchParams);
    send(res, 200, body, maxAge);
  } catch (err) {
    console.error(url.pathname, err.message);
    send(res, 502, { error: err.message });
  }
}).listen(PORT, () => {
  console.log(`world-status relay on http://localhost:${PORT}`);
  console.log(`  OpenSky: ${process.env.OPENSKY_CLIENT_ID ? 'authenticated' : 'anonymous (refresh every 2 min)'}`);
  console.log(`  AIS:     ${process.env.AISSTREAM_KEY ? 'enabled' : 'disabled (set AISSTREAM_KEY)'}`);
  startAis();
});
