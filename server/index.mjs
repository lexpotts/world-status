// World Status data relay.
// Proxies and caches upstream feeds that either block browser CORS, have tight
// rate limits, or (AIS) need a long-lived socket. Run with: node server/index.mjs
import http from 'node:http';
import { decodeGrib2 } from './grib2.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.RELAY_PORT || 8787);
const UA = 'world-status/0.1 (personal dashboard)';
/** Disk cache for things worth keeping across restarts (planet textures, CelesTrak TLEs). */
export const CACHE_DIR = process.env.WS_CACHE_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache');

/** Tiny TTL cache keyed by string; dedupes concurrent fetches. */
export const cache = new Map();
export async function cached(key, ttlMs, loader) {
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

/** Thrown for invalid client input; answered with HTTP 400 instead of 502. */
export class BadRequest extends Error {}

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
  const res = await fetch('https://opensky-network.org/api/states/all', { headers: { 'User-Agent': UA, ...(await openskyAuthHeader()) } });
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
export async function loadFiresForDate(date) {
  const ageDays = (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(date)) / 86400_000;
  if (ageDays < 0) throw new BadRequest('date is in the future');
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
const SAT_GROUPS = new Set(['stations', 'visual', 'active', 'starlink', 'gps-ops', 'weather', 'geo', 'science', 'last-30-days']);
const CELESTRAK_MIN_AGE = 2 * 3600_000;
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
};
const H = 3600_000;
async function fetchGfs(cycle, fh, levelKey) {
  const d = new Date(cycle);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const f = String(fh).padStart(3, '0');
  const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos` +
    `&file=gfs.t${hh}z.pgrb2.1p00.f${f}&${levelKey === 't2m' ? 'var_TMP=on' : 'var_UGRD=on&var_VGRD=on'}&${WIND_LEVELS[levelKey]}=on`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.toString('latin1', 0, 4) !== 'GRIB') return null;
  const msgs = decodeGrib2(buf);
  const q = (a) => Array.from(a, (x) => Math.round(x * 10));
  if (levelKey === 't2m') {
    const t = msgs.find((m) => m.category === 0 && m.parameter === 0);
    if (!t) return null;
    return {
      level: levelKey, refTime: t.refTime, validTime: t.refTime + fh * H, forecastHour: fh,
      nx: t.ni, ny: t.nj, lo1: t.lo1, la1: t.la1, dx: t.di, dy: t.dj, scale: 0.1,
      values: q(t.values.map((k) => k - 273.15)),
    };
  }
  const u = msgs.find((m) => m.parameter === 2), v = msgs.find((m) => m.parameter === 3);
  if (!u || !v) return null;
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
  return {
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
    const rows = await cached(`seaice:${hemi}`, 12 * H, () => loadSeaIceSeries(hemi));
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
  const res = await fetch(TILE_SOURCES[src](z, x, y), { headers: { 'User-Agent': UA } });
  if (res.status === 404 || res.status === 403) return { buf: Buffer.alloc(0), type: 'image/png', empty: true };
  if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
  const v = { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || 'image/png' };
  tileCache.set(key, v);
  if (tileCache.size > 800) tileCache.delete(tileCache.keys().next().value);
  return v;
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

export const routes = {
  '/api/aircraft': async () => [await cached('aircraft', AIRCRAFT_TTL, loadAircraft), 15],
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
  '/api/spaceweather': async () => [await cached('swpc', 5 * 60_000, loadSpaceWeather), 120],
  '/api/volcanoes': async () => [await cached('gvp', 24 * H, loadVolcanoes), 3600],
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
  // Binary responses: proxied tiles and planetary textures.
  const tm = url.pathname.match(/^\/api\/tiles\/(\w+)\/(\d+)\/(\d+)\/(\d+)\.png$/);
  const pm = url.pathname === '/api/planet-texture';
  if (tm || pm) {
    try {
      if (tm) {
        if (!TILE_SOURCES[tm[1]]) return send(res, 404, { error: 'unknown tile source' });
        const t = await proxyTile(tm[1], tm[2], tm[3], tm[4]);
        res.writeHead(t.empty ? 204 : 200, { 'Content-Type': t.type, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
        return res.end(t.buf);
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
    send(res, 200, body, maxAge);
  } catch (err) {
    if (!(err instanceof BadRequest)) console.error(url.pathname, err.message);
    send(res, err instanceof BadRequest ? 400 : 502, { error: err.message });
  }
}

// Start only when run directly (tests import this module).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createRelay().listen(PORT, () => {
    console.log(`world-status relay on http://localhost:${PORT}`);
    console.log(`  OpenSky: ${process.env.OPENSKY_CLIENT_ID ? 'authenticated (refresh every 90 s)' : 'anonymous (refresh every 15 min to stay inside 100 calls/day)'}`);
    console.log(`  AIS:     ${process.env.AISSTREAM_KEY ? 'enabled' : 'disabled (set AISSTREAM_KEY)'}`);
    startAis();
  });
}
