// Point feeds: every source below is fetched, cleaned, cached, served and archived the same way.
// To add one: write an entry with a parser that returns rows, then its look in src/feeds.ts.
//
// A row is { id, lon, lat, t, name, ... }: `t` = ms the observation is from (or null), other fields are the
// feed's own, `ring` = [[lon, lat], ...] for an area (lon/lat are then its middle),
// `lines` = [[[lon, lat], ...], ...] for a river or cable. normalizeRows() enforces it.
import { motion } from './vessels.mjs';

const MIN = 60_000, H = 3600_000, DAY = 24 * H;

const num = (x) => { const n = typeof x === 'string' ? (x.trim() === '' ? NaN : Number(x)) : x; return typeof n === 'number' && Number.isFinite(n) ? n : null; };
/** Text, or null for the many ways sources write "nothing". */
const str = (x) => { const s = x == null ? '' : String(x).trim(); return /^(|null|none|unknown|n\/a|-)$/i.test(s) ? null : s; };
const ms = (x) => { const t = typeof x === 'number' ? x : Date.parse(x); return Number.isFinite(t) ? t : null; };
/** Times written without a zone are UTC in all of these sources. */
const utc = (x) => { const s = str(x); return s ? ms(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s.replace(' ', 'T')}Z`) : null; };
const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
const round = (x, k = 1e4) => Math.round(x * k) / k;

/** Middle of a ring, also when it crosses ±180°. */
export function ringCenter(ring) {
  const x0 = ring[0][0], pts = ring.map(([x, y]) => [x0 + wrap(x - x0), y]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [wrap((Math.min(...xs) + Math.max(...xs)) / 2), (Math.min(...ys) + Math.max(...ys)) / 2];
}
/** Drops what can't be placed, wraps longitudes, empties blank fields, and keeps the newest row per id. */
export function normalizeRows(rows, now = Date.now()) {
  const out = new Map();
  for (const r of rows) {
    const lon = num(r?.lon), lat = num(r?.lat), id = str(r?.id);
    if (!id || lon == null || lat == null || Math.abs(lat) > 90 || Math.abs(lon) > 360 || (lon === 0 && lat === 0)) continue;
    const row = { id, lon: round(wrap(lon)), lat: round(lat), t: r.t ?? null, name: str(r.name) ?? id };
    if (row.t != null && !r.planned && row.t > now + H) continue; // a clock that is wrong
    for (const [k, v] of Object.entries(r)) if (!(k in row) && v != null && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))) row[k] = v;
    const had = out.get(id);
    if (!had || (row.t ?? 0) >= (had.t ?? 0)) out.set(id, row);
  }
  return [...out.values()];
}
/** One CSV line; quotes may hold commas. */
export function csvLine(line) {
  if (!line.includes('"')) return line.split(',');
  return [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, -1);
}

// ---------------------------------------------------------------- parsers
export function parseAdsb(j) {
  const now = num(j.now) ?? Date.now();
  return (j.ac ?? []).map((a) => ({
    id: a.hex, lon: a.lon, lat: a.lat, t: now - (num(a.seen_pos) ?? 0) * 1000, name: str(a.flight) ?? str(a.r) ?? a.hex,
    reg: str(a.r), type: str(a.t), desc: str(a.desc), ground: a.alt_baro === 'ground' || undefined,
    altM: num(a.alt_baro) != null ? Math.round(a.alt_baro * 0.3048) : null, kn: num(a.gs), track: num(a.track) ?? num(a.true_heading), squawk: str(a.squawk),
  }));
}
export const parseFinnishTrains = (j) => j.map((r) => ({
  id: `fi:${r.departureDate}:${r.trainNumber}`, lon: r.location?.coordinates?.[0], lat: r.location?.coordinates?.[1], t: ms(r.timestamp),
  name: `Train ${r.trainNumber}`, kmh: num(r.speed), country: 'Finland', operator: 'Finnish railways',
}));
const COMPASS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
export const parseAmtraker = (j) => Object.values(j).flat().filter((t) => t.trainState !== 'Completed').map((t) => ({
  id: `us:${t.trainID}`, lon: t.lon, lat: t.lat, t: ms(t.lastValTS), name: `${t.routeName ?? 'Train'} ${t.trainNumRaw ?? t.trainNum ?? ''}`,
  kmh: num(t.velocity) != null ? Math.round(t.velocity * 1.609344) : null, track: COMPASS[t.heading], operator: str(t.provider), country: t.provider === 'VIA' ? 'Canada' : 'United States',
  from: str(t.origName), to: str(t.destName), next: str(t.eventName),
}));
export function parseMetars(text) {
  const lines = text.split('\n'), head = lines.findIndex((l) => l.startsWith('raw_text,'));
  if (head < 0) throw new Error('weather station file has no header');
  const cols = lines[head].trim().split(','), at = (n) => cols.indexOf(n);
  const [id, t, lat, lon, temp, dew, dir, wind, gust, vis, slp, alt, wx, cat] =
    ['station_id', 'observation_time', 'latitude', 'longitude', 'temp_c', 'dewpoint_c', 'wind_dir_degrees', 'wind_speed_kt', 'wind_gust_kt', 'visibility_statute_mi', 'sea_level_pressure_mb', 'altim_in_hg', 'wx_string', 'flight_category'].map(at);
  return lines.slice(head + 1).filter(Boolean).map((l) => {
    const c = csvLine(l.trimEnd());
    return { id: c[id], lon: num(c[lon]), lat: num(c[lat]), t: ms(c[t]), tempC: num(c[temp]), dewC: num(c[dew]), dir: num(c[dir]), kn: num(c[wind]), gustKn: num(c[gust]),
      visMi: str(c[vis]), hPa: num(c[slp]) ?? (num(c[alt]) != null ? Math.round(c[alt] * 338.639) / 10 : null), wx: str(c[wx]), cat: str(c[cat]) };
  });
}
export const parseStationNames = (j) => Object.fromEntries(j.filter((s) => s.icaoId && s.site).map((s) => [s.icaoId, [s.site, s.country].filter(Boolean).join(', ')]));
const PLATFORMS = [[/DRIFT/i, 'drifter'], [/ARGO|PROFIL|FLOAT/i, 'float'], [/GLIDER|UNMANNED|USV|AUTONOMOUS|SAILDRONE/i, 'robot'], [/SHIP|VOS|VOLUNTEER/i, 'ship'], [/TIDE|SHORE|C-MAN|COAST/i, 'coast'], [/TSUNAMI|DART/i, 'tsunami'], [/BUOY|MOOR/i, 'buoy']];
export const platformKind = (type) => PLATFORMS.find(([re]) => re.test(type ?? ''))?.[1] ?? 'other';
/** NOAA OSMC: platform_code, platform_type, country, time, latitude, longitude, sst, slp */
export const parseOsmc = (text) => text.split('\n').filter(Boolean).map((l) => {
  const [id, type, country, t, lat, lon, sst, slp] = csvLine(l.trimEnd());
  return { id, lon: num(lon), lat: num(lat), t: ms(t), kind: platformKind(type), type: str(type)?.toLowerCase(), country: str(country), sstC: num(sst), hPa: num(slp) };
});
/** NOAA's latest buoy reports, as columns with a heading; MM = missing. Only the ones that measure waves. */
export function parseWaves(text) {
  const lines = text.split('\n').filter(Boolean), cols = lines[0].replace('#', '').trim().split(/\s+/), at = (n) => cols.indexOf(n);
  if (at('WVHT') < 0) throw new Error('buoy file has no wave column');
  return lines.filter((l) => !l.startsWith('#')).map((l) => {
    const c = l.trim().split(/\s+/), v = (n) => num(c[at(n)]);
    const [y, mo, d, h, mi] = ['YYYY', 'MM', 'DD', 'hh', 'mm'].map(v);
    return { id: c[0], lat: v('LAT'), lon: v('LON'), t: ms(Date.UTC(y, mo - 1, d, h, mi)), name: `Buoy ${c[0]}`, waveM: v('WVHT'), periodS: v('DPD'), from: v('MWD'), windMs: v('WSPD'), windFrom: v('WDIR'), seaC: v('WTMP'), airC: v('ATMP') };
  }).filter((r) => r.waveM != null && r.waveM < 30);
}
/** Germany's hourly gamma dose rates (BfS), microsieverts an hour. Stations that are broken or being tested are left out. */
export const parseGermanDose = (j) => j.features.filter((f) => f.properties.site_status === 1 && num(f.properties.value) != null).map(({ geometry: g, properties: p }) => ({
  id: `de-${p.id}`, lon: g.coordinates[0], lat: g.coordinates[1], t: utc(p.end_measure), name: str(p.name), country: 'Germany', usv: num(p.value), skyUsv: num(p.value_cosmic) }));
/** Finland's 10-minute dose rates (STUK, through the weather service): a list of names, one of places and times, one of values, in the same order. */
export function parseFinnishDose(xml) {
  const names = [...xml.matchAll(/<gml:Point gml:id="point-([^"]+)"[\s\S]*?<gml:name>([^<]*)<\/gml:name>\s*<gml:pos>([^<]*)</g)].map(([, id, name, pos]) => ({ id, name, at: pos.trim().split(/\s+/).map(Number) }));
  const table = (tag) => (xml.match(new RegExp(`<${tag}>([^<]*)<`))?.[1] ?? '').trim().split('\n').map((l) => l.trim().split(/\s+/).map(num)).filter((r) => r.length > 1);
  const fields = [...xml.matchAll(/<swe:field name="([^"]+)"/g)].map((m) => m[1]), k = fields.indexOf('DR_PT10M_avg'), places = table('gmlcov:positions'), values = table('gml:doubleOrNilReasonTupleList');
  if (k < 0 || places.length !== values.length) throw new Error('Finnish radiation list has changed');
  const nameAt = new Map(names.map((n) => [n.at.join(), n]));
  return places.map(([lat, lon, s], i) => { const n = nameAt.get(`${lat},${lon}`); return { id: `fi-${n?.id ?? `${lat},${lon}`}`, lon, lat, t: s * 1000, name: n?.name, country: 'Finland', usv: values[i][k] }; }).filter((r) => r.usv != null);
}
/**
 * One US tide gauge: the last hour of readings against its usual higher high tide and its flood levels.
 * All heights here are meters above the gauge's own zero.
 */
export function parseTide(s, j, now = Date.now()) {
  const all = (j.data ?? []).map((d) => ({ t: utc(d.t), v: num(d.v) })).filter((d) => d.t != null && d.v != null), last = all[all.length - 1];
  if (!last || now - last.t > 3 * H) return null;
  const hours = (last.t - all[0].t) / H, rate = hours >= 0.4 ? (last.v - all[0].v) / hours : null; // m an hour
  const flood = ['major', 'moderate', 'minor'].find((k) => s.flood[k] != null && last.v >= s.flood[k]);
  return { id: s.id, lon: s.lon, lat: s.lat, t: last.t, name: s.name, state: s.state, aboveM: round(last.v - s.high, 100), rate: rate == null ? null : round(rate, 100), flood, toFloodM: !flood && s.flood.minor != null ? round(s.flood.minor - last.v, 100) : null };
}
/** `f` over a list, `n` at a time; what fails is left out. */
async function each(list, n, f) {
  const out = [], left = [...list];
  await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) { const r = await Promise.resolve(f(x)).catch(() => null); if (r) out.push(r); } }));
  return out;
}
/** "SOUTH OF JAVA" → "South of Java"; text that isn't all capitals stays. */
export const calm = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/\s+/g, ' ').replace(/(^|[\s(.,:/-])([a-z\u00e0-\u00ff])/g, (_, a, b) => a + b.toUpperCase()).replace(/ (Of|The|And|Near|Off|In) (?=\S)/g, (w) => w.toLowerCase()) : s);
const CAUSES = ['unknown', 'earthquake', 'probably an earthquake', 'earthquake and landslide', 'volcano and earthquake', 'volcano, earthquake and landslide', 'volcano', 'volcano and landslide', 'landslide', 'weather', 'explosion', 'tide'];
/** NOAA's list of historic tsunamis or earthquakes. `part`: how much of the date is known (year, month, day). Years before the common era are negative. */
export const parseHistory = (items) => items.filter((e) => e.publish !== false && num(e.year) != null).map((e) => {
  const d = new Date(0);
  d.setUTCFullYear(e.year, (e.month ?? 7) - 1, e.day ?? (e.month ? 15 : 1));
  d.setUTCHours(e.day ? e.hour ?? 12 : 12, e.day ? e.minute ?? 0 : 0);
  return { id: String(e.id), lon: e.longitude, lat: e.latitude, t: d.getTime(), part: !e.month ? 'year' : !e.day ? 'month' : 'day', name: calm(str(e.locationName)), country: calm(str(e.country)),
    mag: num(e.eqMagnitude), waterM: num(e.maxWaterHeight), deaths: num(e.deathsTotal), cause: CAUSES[e.causeCode], sure: e.eventValidity === 4 || undefined };
});
/** US volcanoes above their normal alert level; places come from the list of all US volcanoes. */
export function parseVolcanoAlerts(alerts, all) {
  const at = new Map(all.map((v) => [v.vnum, v]));
  return alerts.map((a) => { const v = at.get(a.vnum); return { id: a.vnum, lon: v?.longitude, lat: v?.latitude, t: utc(a.sent_utc), name: a.volcano_name, level: str(a.alert_level)?.toLowerCase(), color: str(a.color_code)?.toLowerCase(), by: str(a.obs_fullname),
    link: /^https:\/\/volcanoes\.usgs\.gov\//.test(a.notice_url ?? '') ? a.notice_url : null }; });
}
/** One tsunami center's newest bulletin (Atom). `level`: warning, advisory, watch, threat or information. */
export function parseTsunami(xml) {
  const text = (s) => str(s?.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' '));
  const center = /PACIFIC/i.test(xml.split('<entry>')[0]) ? 'Pacific Tsunami Warning Center' : 'US National Tsunami Warning Center';
  return xml.split('<entry>').slice(1).map((e) => {
    const tag = (n) => e.match(new RegExp(`<${n}>([^<]*)</${n}>`))?.[1], field = (n) => text(e.match(new RegExp(`<strong>${n}:\\s*</strong>([\\s\\S]*?)<br`))?.[1]);
    const link = e.match(/href="(https:\/\/www\.tsunami\.gov\/events\/[^"\s]+\.txt)"/)?.[1] ?? null, place = text(tag('title')), mag = field('Preliminary Magnitude')?.match(/[\d.]+/)?.[0];
    return { id: link?.match(/events\/(\w+\/\d+\/\d+\/\d+\/\w+)/)?.[1] ?? tag('id'), lon: num(tag('geo:long')), lat: num(tag('geo:lat')), t: utc(tag('updated')),
      name: calm(place), level: field('Category')?.toLowerCase() ?? 'information', mag: num(mag), note: field('Note')?.replace(/^\*\s*/, '') ?? null, center, link };
  });
}
export const parseSigmets = (j) => j.flatMap((s) => {
  const rings = (Array.isArray(s.coords?.[0]) ? s.coords : [s.coords ?? []]).map((r) => r.map((p) => [p.lon, p.lat])).filter((r) => r.length > 2);
  return rings.map((ring, i) => {
    const [lon, lat] = ringCenter(ring);
    return { id: `${s.icaoId}-${s.firId}-${s.seriesId}-${s.validTimeFrom}-${i}`, lon, lat, ring, t: s.validTimeFrom * 1000, until: s.validTimeTo * 1000, planned: true, name: str(s.firName) ?? s.firId,
      hazard: s.hazard, severity: str(s.qualifier), baseFt: num(s.base), topFt: num(s.top), raw: str(s.rawSigmet) };
  });
});
export const parseAlerts = (j) => j.features.flatMap((f) => {
  const g = f.geometry, p = f.properties;
  const rings = g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((c) => c[0]) : [];
  return rings.map((ring, i) => {
    const [lon, lat] = ringCenter(ring);
    return { id: `${p.id}${i || ''}`, lon, lat, ring: ring.map(([x, y]) => [round(x, 1e3), round(y, 1e3)]), t: ms(p.onset ?? p.sent), until: ms(p.ends ?? p.expires), planned: true, name: p.event, severity: p.severity, area: str(p.areaDesc), headline: str(p.headline) };
  });
});
const GDACS_KIND = { EQ: 'earthquake', TC: 'cyclone', FL: 'flood', VO: 'volcano', DR: 'drought', WF: 'wildfire', TS: 'tsunami' };
export const parseGdacs = (j) => (j.features ?? []).map(({ geometry: g, properties: p }) => ({
  id: `${p.eventtype}${p.eventid}`, lon: g?.coordinates?.[0], lat: g?.coordinates?.[1], t: utc(p.fromdate), until: utc(p.todate), planned: true,
  name: str(p.name), kind: GDACS_KIND[p.eventtype] ?? 'other', level: str(p.alertlevel)?.toLowerCase(), severity: p.severitydata?.severity ? str(p.severitydata.severitytext) : null, country: str(p.country), url: str(p.url?.report),
}));
export function parseFireballs(j) {
  const f = Object.fromEntries(j.fields.map((n, i) => [n, i]));
  return j.data.map((r) => ({
    id: r[f.date], t: utc(r[f.date]), lon: num(r[f.lon]) == null ? null : num(r[f.lon]) * (r[f['lon-dir']] === 'W' ? -1 : 1), lat: num(r[f.lat]) == null ? null : num(r[f.lat]) * (r[f['lat-dir']] === 'S' ? -1 : 1),
    name: 'Fireball', kt: num(r[f['impact-e']]), altKm: num(r[f.alt]), kms: num(r[f.vel]),
  }));
}
export const parseLaunches = (j) => j.results.map((l) => ({
  id: l.id, lon: num(l.pad?.longitude), lat: num(l.pad?.latitude), t: ms(l.net), planned: true, name: str(l.name), status: str(l.status?.abbrev), exact: ['SEC', 'MIN'].includes(l.net_precision?.abbrev) || undefined,
  precision: str(l.net_precision?.name), agency: str(l.launch_service_provider?.name), pad: str(l.pad?.name), site: str(l.pad?.location?.name), orbit: str(l.mission?.orbit?.name), about: str(l.mission?.description)?.slice(0, 400),
}));
export const parseSondes = (j) => Object.values(j).map((frames) => {
  const f = Object.values(frames).sort((a, b) => ms(a.datetime) - ms(b.datetime)).at(-1);
  return f && { id: f.serial, lon: f.lon, lat: f.lat, t: ms(f.datetime), name: `${str(f.type) ?? 'Weather balloon'} ${f.serial}`, altM: num(f.alt) != null ? Math.round(f.alt) : null, climb: num(f.vel_v) != null ? round(f.vel_v, 10) : null,
    ms: num(f.vel_h) != null ? round(f.vel_h, 10) : null, track: num(f.heading), tempC: num(f.temp), maker: str(f.manufacturer) };
}).filter(Boolean);

/** Gauges with known flood levels, one page. The service writes levels as text and times without a zone (UTC). */
export const parseRivers = (j) => (j.features ?? []).map(({ attributes: a }) => ({
  id: a.gaugelid, lon: a.longitude, lat: a.latitude, t: utc(a.obstime), name: line2(str(a.waterbody), str(a.location)), state: str(a.state), status: str(a.status),
  level: num(a.observed), units: str(a.units), flood: positive(a.flood), major: positive(a.major),
})).map((r) => (r.flood && r.major > r.flood && r.level > r.major + 3 * (r.major - r.flood) ? { ...r, doubt: true } : r)); // far past any real flood: a broken gauge
const middle = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const positive = (x) => { const n = num(x); return n != null && n > 0 ? n : null; };
const line2 = (a, b) => (a && b ? `${a} at ${b}` : a ?? b);
/** Fine dust by place: the middle reading of the last few minutes, outdoor sensors only. A stuck sensor reads 0 or its top value. */
export function parseAir(j) {
  if (!Array.isArray(j)) throw new Error('Sensor.Community has no readings to give right now'); // it sends "null"
  const at = new Map();
  for (const r of j) {
    const l = r.location, v = num(r.sensordatavalues?.find((s) => s.value_type === 'P2')?.value), t = utc(r.timestamp);
    if (!l || l.indoor || v == null || v <= 0 || v >= 900 || t == null) continue;
    const o = at.get(l.id) ?? { id: `s${l.id}`, lon: Number(l.longitude), lat: Number(l.latitude), t: 0, name: 'Air sensor', country: str(l.country), all: [] };
    o.all.push(v); o.t = Math.max(o.t, t); at.set(l.id, o);
  }
  const rows = [...at.values()].map(({ all, ...o }) => ({ ...o, pm25: round(middle(all), 10) })), near = new Map(), cell = (r, x = 0, y = 0) => `${Math.floor(r.lon) + x},${Math.floor(r.lat) + y}`;
  for (const r of rows) near.set(cell(r), [...(near.get(cell(r)) ?? []), r.pm25]);
  // Very high, while four or more others within a degree or two read under a fifth of it: more likely a broken sensor than smoke.
  return rows.map((r) => {
    if (r.pm25 < 100) return r;
    const all = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => near.get(cell(r, x, y)) ?? []));
    return all.length > 4 && middle(all) < r.pm25 / 5 ? { ...r, doubt: true } : r;
  });
}
const thin = (line) => line.map(([x, y]) => [round(wrap(x), 1e3), round(y, 1e3)]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
const parts = (g) => (g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []).map(thin).filter((l) => l.length > 1);
/** Lines that belong together (a river comes in pieces) become one row, placed at the middle of the longest piece. */
function lineRows(features, key, fields) {
  const by = new Map();
  for (const f of features) { const id = str(key(f.properties)), lines = parts(f.geometry); if (id && lines.length) by.set(id, { ...by.get(id), ...fields(f.properties), id, lines: [...(by.get(id)?.lines ?? []), ...lines] }); }
  return [...by.values()].map((r) => { const l = r.lines.reduce((a, b) => (b.length > a.length ? b : a)), [lon, lat] = l[l.length >> 1]; return { ...r, lon, lat }; });
}
export const parseCables = (j) => lineRows(j.features, (p) => p.id, (p) => ({ name: str(p.name), color: /^#[0-9a-f]{6}$/i.test(p.color ?? '') ? p.color : null }));
export const parseWaterways = (j) => lineRows(j.features, (p) => p.name && (p.rivernum ? `${p.rivernum}` : p.name), (p) => ({ name: str(p.name_en) ?? str(p.name), local: str(p.name), rank: num(p.scalerank) }));
export const parseDisputed = (j) => j.features.flatMap(({ properties: p, geometry: g }, k) => (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((c) => c[0])).map((ring, i) => {
  const [lon, lat] = ringCenter(ring), breakaway = /breakaway/i.test(p.TYPE);
  return { id: `${p.BRK_A3 ?? k}-${k}-${i}`, lon, lat, ring: thin(ring), name: str(p.BRK_NAME) ?? str(p.NAME), breakaway: breakaway || undefined, claim: str(p.NOTE_BRK) };
}));
const EARTH = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
/** WRI's list of power plants; those under 10 MW (over a third) are left out. */
export function parsePlants(csv) {
  const [head, ...rows] = csv.trim().split(/\r?\n/).map(csvLine), at = Object.fromEntries(head.map((k, i) => [k, i]));
  return rows.map((r) => ({
    id: r[at.gppd_idnr], lon: r[at.longitude], lat: r[at.latitude], name: r[at.name], country: str(r[at.country_long]), fuel: str(r[at.primary_fuel]),
    mw: round(num(r[at.capacity_mw]) ?? 0, 10), since: Math.round(num(r[at.commissioning_year]) ?? 0) || null, owner: str(r[at.owner]),
  })).filter((p) => p.mw >= 10);
}
/** Finland's open ship positions → the relay's ship rows [mmsi, lon, lat, sog, cog, heading, tMs]. */
export const parseFinnishShips = (j) => j.features.map(({ mmsi, geometry: g, properties: p }) => {
  return [mmsi, g.coordinates[0], g.coordinates[1], ...motion(p.sog, p.cog, p.heading), p.timestampExternal];
}).filter((r) => r[0] > 0 && Math.abs(r[2]) <= 90 && r[6] > 0);
export const FINNISH_SHIPS = 'https://meri.digitraffic.fi/api/ais/v1';

/** "…, Sunday, December 27, 2026 through Thursday, December 31, 2026 Local": first and last day (null = until further notice). */
const TITLE_DAY = /(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, ([A-Z][a-z]+ \d{1,2}, \d{4})/g;
export function parseFlightLimits(j) {
  return (j.features ?? []).flatMap(({ geometry: g, properties: p }) => {
    const title = str(p?.TITLE) ?? '', at = title.search(TITLE_DAY), days = [...title.matchAll(TITLE_DAY)].map((m) => ms(`${m[1]} UTC`)).filter((t) => t != null);
    const rings = g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((c) => c[0]) : [], notam = str(p?.NOTAM_KEY)?.split('-')[0];
    return !notam ? [] : rings.filter((r) => r?.length > 2).map((raw, i) => {
      const ring = thin(raw), [lon, lat] = ringCenter(ring), n = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(p.LAST_MODIFICATION_DATETIME ?? '');
      return { id: `${p.NOTAM_KEY}${i ? `:${i}` : ''}`, notam, lon, lat, ring, t: n ? Date.UTC(+n[1], n[2] - 1, +n[3], +n[4], +n[5]) : null, name: (at > 0 ? title.slice(0, at) : title).replace(/[,\s]+$/, '') || notam,
        kind: str(p.LEGAL)?.toLowerCase() ?? null, from: days[0] ?? null, lastDay: days[1] ?? null }; // dates are local, so good to about half a day
    });
  });
}
/**
 * Radio Browser's stations, one row per place with its stations inside (they pile up in cities). Only streams
 * a browser can play over https. `vague`: many stations at one point with no region given is the middle of a country.
 */
export function parseRadio(j) {
  const by = new Map(), seen = new Set();
  for (const s of j) {
    const url = str(s.url_resolved), lon = num(s.geo_long), lat = num(s.geo_lat), name = str(s.name);
    if (!name || lon == null || lat == null || s.hls || !/^https:\/\//i.test(url ?? '') || /^(FLV|UNKNOWN)$/i.test(s.codec ?? '') || seen.has(url)) continue;
    seen.add(url);
    const id = `${lat.toFixed(2)},${lon.toFixed(2)}`, at = by.get(id) ?? by.set(id, { id, lon, lat, t: null, stations: [], n: 0, bare: 0, country: str(s.countrycode), region: null }).get(id);
    at.n++; if (!str(s.state)) at.bare++; at.region ??= str(s.state);
    if (at.stations.length < 40) at.stations.push({ name: name.slice(0, 80), url, tags: str(s.tags)?.split(',').slice(0, 4).join(', '), lang: str(s.language), kbps: num(s.bitrate) || undefined });
  }
  return [...by.values()].map(({ bare, ...r }) => ({ ...r, name: r.stations[0].name, vague: (r.n >= 15 && bare > r.n / 2) || undefined }));
}

// ---------------------------------------------------------------- the feeds
const iso = (t) => new Date(t).toISOString();
const month0 = (t, n = 0) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1); };
/** Every page of a list in NOAA's hazard database, 200 rows at a time; it is slow, so two at once. */
async function ncei(get, what) {
  const page = async (n) => (await get(`https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/${what}&itemsPerPage=200&page=${n}`, { signal: AbortSignal.timeout(60_000) })).json();
  const first = await page(1), out = [first.items];
  for (let n = 2; n <= Math.min(first.totalPages, 30); n += 2) out.push(...(await Promise.all([n, n + 1].filter((x) => x <= first.totalPages).map(page))).map((p) => p.items));
  return parseHistory(out.flat());
}
/**
 * load({ get, cached, t }) → rows. `t` is only set for feeds with `history: 'source'`, which can answer any past time.
 * ttl    how long a live answer is reused (also the fastest we ever ask the source)
 * hold   a row missing from a new answer stays until it is this old (for sources that send only part each time)
 * keep   archive a snapshot every `everyMs` for `days`; `tier` as in store.mjs
 */
export const FEEDS = {
  military: { ttl: 2 * MIN, keep: { everyMs: 30 * MIN, days: 90, tier: 'medium' },
    load: async ({ get }) => parseAdsb(await (await get('https://api.adsb.lol/v2/mil')).json()) },
  trains: { ttl: MIN, keep: { everyMs: 30 * MIN, days: 30, tier: 'medium' },
    // One railway being down must not hide the other.
    load: async ({ get }) => some([
      async () => parseFinnishTrains(await (await get('https://rata.digitraffic.fi/api/v1/train-locations/latest/')).json()),
      async () => parseAmtraker(await (await get('https://api-v3.amtraker.com/v3/trains')).json()),
    ]) },
  stations: { ttl: 10 * MIN, keep: { everyMs: 3 * H, days: 60, tier: 'medium' },
    load: async ({ get, gunzip, cached }) => {
      const names = await cached('station-names', 30 * DAY, async () => parseStationNames(JSON.parse(await gunzip(await get('https://aviationweather.gov/data/cache/stations.cache.json.gz')))), { persist: true }).catch(() => ({}));
      return parseMetars(await gunzip(await get('https://aviationweather.gov/data/cache/metars.cache.csv.gz'))).map((r) => ({ ...r, name: names[r.id] }));
    } },
  ocean: { ttl: 30 * MIN, keep: { everyMs: 6 * H, days: 90, tier: 'medium' },
    load: async ({ get }) => parseOsmc(await (await get('https://osmc.noaa.gov/erddap/tabledap/OSMC_flattened.csv0?platform_code%2Cplatform_type%2Ccountry%2Ctime%2Clatitude%2Clongitude%2Csst%2Cslp&time%3E%3Dnow-12hours')).text()) },
  waves: { ttl: 15 * MIN, keep: { everyMs: 3 * H, days: 90, tier: 'medium' },
    load: async ({ get }) => parseWaves(await (await get('https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt')).text()) },
  // NOAA answers for one gauge at a time: about 240 small requests, eight at once.
  tides: { ttl: 20 * MIN, keep: { everyMs: 3 * H, days: 90, tier: 'medium' },
    load: async ({ get, cached }) => {
      const api = 'https://api.tidesandcurrents.noaa.gov', ask = async (u) => (await get(`${api}/${u}`)).json();
      const gauges = await cached('tide-gauges', 30 * DAY, async () => {
        const { stations } = await ask('mdapi/prod/webapi/stations.json?type=waterlevels&expand=floodlevels&units=metric');
        const list = await each(stations.filter((s) => s.tidal), 8, async (s) => {
          const high = num((await ask(`mdapi/prod/webapi/stations/${s.id}/datums.json?units=metric`)).datums?.find((d) => d.name === 'MHHW')?.value), f = s.floodlevels ?? {};
          return high == null ? null : { id: s.id, lon: s.lng, lat: s.lat, name: s.name, state: str(s.state), high, flood: Object.fromEntries(['minor', 'moderate', 'major'].map((k) => [k, num(f[`nws_${k}`]) ?? num(f[`nos_${k}`])])) };
        });
        if (list.length < 150) throw new Error('too few tide gauges answered');
        return list;
      }, { persist: true });
      const rows = await each(gauges, 8, async (s) => parseTide(s, await ask(`api/prod/datagetter?range=1&station=${s.id}&product=water_level&datum=STND&time_zone=gmt&units=metric&format=json`)));
      if (!rows.length) throw new Error('no tide gauge answered');
      return rows;
    } },
  radiation: { ttl: 30 * MIN, keep: { everyMs: 6 * H, days: 365, tier: 'medium' },
    load: async ({ get }) => (await some([
      async () => parseGermanDose(await (await get('https://www.imis.bfs.de/ogc/opendata/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=opendata:odlinfo_odl_1h_latest&outputFormat=application/json')).json()),
      async () => parseFinnishDose(await (await get('https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=stuk::observations::external-radiation::latest::multipointcoverage')).text()),
    ])).filter((r) => r.t > Date.now() - DAY) },
  // Each center publishes only its newest bulletin; `hold` keeps the earlier ones on the map for a week.
  tsunami: { ttl: 2 * MIN, hold: 7 * DAY, keep: { everyMs: H, days: 365, tier: 'medium' },
    load: async ({ get }) => (await Promise.all(['PAAQ', 'PHEB'].map(async (c) => parseTsunami(await (await get(`https://www.tsunami.gov/events/xml/${c}Atom.xml`)).text())))).flat() },
  'past-tsunamis': { ttl: 30 * DAY, persist: true, load: ({ get }) => ncei(get, 'tsunamis/events?minEventValidity=3') },
  'past-quakes': { ttl: 30 * DAY, persist: true, load: ({ get }) => ncei(get, 'earthquakes?minDeathsTotal=1') },
  'volcano-alerts': { ttl: 15 * MIN, keep: { everyMs: 6 * H, days: 365, tier: 'medium' },
    load: async ({ get, cached }) => {
      const ask = async (what) => (await get(`https://volcanoes.usgs.gov/hans-public/api/volcano/${what}`)).json();
      return parseVolcanoAlerts(await ask('getElevatedVolcanoes'), await cached('us-volcanoes', 30 * DAY, () => ask('getUSVolcanoes'), { persist: true }));
    } },
  sigmets: { ttl: 5 * MIN, keep: { everyMs: H, days: 90, tier: 'medium' },
    load: async ({ get }) => parseSigmets(await (await get('https://aviationweather.gov/api/data/isigmet?format=json')).json()) },
  'flight-limits': { ttl: 15 * MIN, keep: { everyMs: 6 * H, days: 365, tier: 'medium' },
    load: async ({ get }) => parseFlightLimits(await (await get('https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&maxFeatures=1000&outputFormat=application/json&srsname=EPSG:4326')).json()) },
  // Run by volunteers on a few servers: the 8,000 most played, once a week.
  radio: { ttl: 7 * DAY, persist: true,
    load: async ({ get }) => {
      const ask = async (host) => parseRadio(await (await get(`https://${host}.api.radio-browser.info/json/stations/search?has_geo_info=true&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=8000`, { signal: AbortSignal.timeout(60_000) })).json());
      return ask('de1').catch(() => ask('fi1'));
    } },
  alerts: { ttl: 2 * MIN, keep: { everyMs: H, days: 60, tier: 'medium' },
    load: async ({ get }) => parseAlerts(await (await get('https://api.weather.gov/alerts/active?status=actual')).json()) },
  rivers: { ttl: 15 * MIN, keep: { everyMs: 6 * H, days: 60, tier: 'medium' },
    // Out-of-service gauges and ones with no flood level set are left out. The service sends 10,000 at a time.
    load: async ({ get }) => {
      const rows = [], url = (from) => `https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/0/query?where=${encodeURIComponent("status in ('no_flooding','action','minor','moderate','major','low_threshold')")}&outFields=gaugelid,status,location,waterbody,state,obstime,units,flood,major,observed,secvalue,secunit,latitude,longitude&orderByFields=objectid&returnGeometry=false&f=json&resultOffset=${from}`;
      for (let page = 0; page < 4; page++) {
        const j = await (await get(url(rows.length))).json();
        if (j.error) throw new Error(`river gauges: ${j.error.message ?? 'refused'}`);
        rows.push(...parseRivers(j));
        if (!j.exceededTransferLimit) break;
      }
      return rows;
    } },
  // The file covers a few minutes and is at times half empty, so a sensor's last reading stands for an hour.
  air: { ttl: 5 * MIN, hold: H, keep: { everyMs: 6 * H, days: 30, tier: 'medium' },
    // When their live file is empty, the averages of the last hour stand in, or else of the last day (a 9 MB file, so asked for less often).
    load: async ({ get, cached }) => {
      const ask = async (file) => parseAir(await (await get(`https://data.sensor.community/static/v2/${file}`)).json());
      return ask('data.dust.min.json').catch(() => ask('data.1h.json'))
        .catch(() => cached('air-day', 30 * MIN, async () => (await ask('data.24h.json')).filter((r) => r.t > Date.now() - 3 * H).map((r) => ({ ...r, day: true }))));
    } },
  sondes: { ttl: 2 * MIN, keep: { everyMs: H, days: 60, tier: 'medium' },
    load: async ({ get }) => parseSondes(await (await get('https://api.v2.sondehub.org/sondes/telemetry?duration=1h')).json()) },
  disasters: { ttl: 30 * MIN, history: 'source',
    load: async ({ get, t }) => {
      const day = (x) => iso(x).slice(0, 10), to = t ?? Date.now();
      const ask = async (types, levels) => parseGdacs(await (await get(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=${types}&fromdate=${day(to - 14 * DAY)}&todate=${day(to)}&alertlevel=${levels}`)).json());
      return some([() => ask('EQ;TC;FL;VO;DR;WF', 'orange;red'), () => ask('TC;FL;VO', 'green')]);
    } },
  fireballs: { ttl: DAY, persist: true,
    load: async ({ get }) => parseFireballs(await (await get('https://ssd-api.jpl.nasa.gov/fireball.api?req-loc=true')).json()) },
  cables: { ttl: 30 * DAY, persist: true,
    load: async ({ get }) => parseCables(await (await get('https://www.submarinecablemap.com/api/v3/cable/cable-geo.json')).json()) },
  waterways: { ttl: 365 * DAY, persist: true,
    load: async ({ get }) => parseWaterways(await (await get(`${EARTH}ne_50m_rivers_lake_centerlines.geojson`)).json()) },
  disputed: { ttl: 90 * DAY, persist: true,
    load: async ({ get }) => parseDisputed(await (await get(`${EARTH}ne_50m_admin_0_breakaway_disputed_areas.geojson`)).json()) },
  plants: { ttl: 365 * DAY, persist: true, // a finished list: version 1.3, June 2021
    load: async ({ get }) => parsePlants(await (await get('https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv')).text()) },
  launches: { ttl: H, history: 'source',
    // Whole months, kept: the source allows 15 requests an hour.
    load: async ({ get, cached, t }) => {
      const at = t ?? Date.now(), rows = [];
      for (let m = month0(at - 14 * DAY); m <= at + 30 * DAY; m = month0(m, 1)) {
        const done = month0(m, 1) < Date.now() - 7 * DAY;
        rows.push(...await cached(`launches:${iso(m).slice(0, 7)}`, done ? 3650 * DAY : 2 * H, async () =>
          parseLaunches(await (await get(`https://ll.thespacedevs.com/2.3.0/launches/?net__gte=${iso(m)}&net__lt=${iso(month0(m, 1))}&limit=100&mode=normal`)).json()), { persist: true }));
      }
      return rows.filter((r) => r.t > at - 14 * DAY && r.t < at + 30 * DAY);
    } },
};
/** Rows of every source that answered; fails only when none did. */
async function some(asks) {
  const got = await Promise.allSettled(asks.map((f) => f()));
  const ok = got.filter((g) => g.status === 'fulfilled');
  if (!ok.length) throw got[0].reason;
  return ok.flatMap((g) => g.value);
}
const kept = Object.entries(FEEDS).filter(([, f]) => f.keep);
export const FEED_RETENTION = Object.fromEntries(kept.map(([id, f]) => [`feed:${id}`, { tier: f.keep.tier, days: f.keep.days }]));
/** How far from a saved snapshot it still answers for. */
export const FEED_REACH = Object.fromEntries(kept.map(([id, f]) => { const r = Math.max(35 * MIN, f.keep.everyMs * 0.75); return [`feed:${id}`, [r, r]]; }));

/** @param deps { get, gunzip, cached, store: () => Store, notRecorded } */
export function createFeeds(deps) {
  const held = new Map();
  const live = (id) => deps.cached(`feed:${id}`, FEEDS[id].ttl, async () => {
    const { hold } = FEEDS[id];
    let rows;
    if (hold) {
      // What is still fresh: from the last answer, or after a restart from the archive.
      const before = (held.get(id) ?? deps.store().nearest(`feed:${id}`, Date.now(), hold)?.value ?? []).filter((r) => r.t > Date.now() - hold);
      const got = await FEEDS[id].load(deps).catch((e) => { if (before.length) return []; throw e; });
      held.set(id, rows = normalizeRows([...before, ...got]));
    } else rows = normalizeRows(await FEEDS[id].load(deps));
    return { feed: id, time: Date.now(), rows };
  }, { persist: !!FEEDS[id].persist });
  return {
    async at(id, t) {
      const f = FEEDS[id];
      if (t == null || f.persist) return live(id);
      if (f.history === 'source') {
        const day = Math.floor(t / DAY) * DAY;
        return deps.cached(`feed:${id}:${day}`, 30 * DAY, async () => ({ feed: id, time: day, rows: normalizeRows(await f.load({ ...deps, t: day + DAY - 1 }), day + DAY) }));
      }
      const s = deps.store().nearest(`feed:${id}`, t, FEED_REACH[`feed:${id}`][0]);
      return s ? { feed: id, time: s.t, rows: s.value, recorded: true } : deps.notRecorded('data', `feed:${id}`);
    },
    /** Save one snapshot of every feed that is due. A feed that fails doesn't stop the rest. */
    async record(now = Date.now()) {
      const failed = [];
      let saved = 0;
      for (const [id, f] of kept) {
        if (now - (deps.store().latestTime(`feed:${id}`) ?? 0) < f.keep.everyMs - 2 * MIN) continue;
        try { const d = await live(id); if (d.rows.length && now - d.time < f.keep.everyMs) { deps.store().put(`feed:${id}`, d.time, d.rows); saved++; } } catch (e) { failed.push(`${id}: ${e.message}`); }
      }
      if (failed.length) throw new Error(failed.join('; '));
      return saved;
    },
  };
}
