// Marine life parsing (no network, no state): satellite-tag tracks, iNaturalist sightings and
// Acartia whale reports. The relay (index.mjs) fetches and caches; tests feed these directly.

const HOUR = 3600_000, DAY = 24 * HOUR;
const lon180 = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
const r3 = (x) => Math.round(x * 1e3) / 1e3;

// ---------------------------------------------------------------- tags (TOPP, NOAA CoastWatch ERDDAP)
/** One position per animal per day. 0-360° longitudes, Argos quality class in LC. */
export const TOPP_URL = 'https://coastwatch.pfeg.noaa.gov/erddap/tabledap/gtoppAT.csv0' +
  '?commonName,toppID,isDrifter,time,longitude,latitude,LC&time%3E=1995-01-01&orderByClosest(%22toppID,time,1%20day%22)';

/** Broad group from a common name ("Whale Shark" is a shark, "Manta Ray" goes with them). */
export function animalGroup(name) {
  if (/shark|\bray\b/i.test(name)) return 'shark';
  if (/whale|dolphin|porpoise/i.test(name)) return 'whale';
  if (/\bseal\b|sea lion/i.test(name)) return 'seal';
  if (/turtle/i.test(name)) return 'turtle';
  if (/albatross|shearwater|petrel|booby|penguin|murre|auklet|gull|tern|frigatebird|cormorant/i.test(name)) return 'bird';
  if (/squid/i.test(name)) return 'squid';
  return 'fish';
}

const km = (a, b) => {
  const r = Math.PI / 180, h = Math.sin(((b[2] - a[2]) * r) / 2) ** 2 +
    Math.cos(a[2] * r) * Math.cos(b[2] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
/**
 * Satellite-tag fixes can be hundreds of km off. Drop fixes the animal could only have reached
 * faster than `maxKmh` from both neighbours (from the only neighbour at either end).
 */
export function dropImpossible(points, maxKmh) {
  let pts = points;
  for (let pass = 0; pass < 6; pass++) {
    const tooFast = pts.slice(1).map((p, i) => km(pts[i], p) / Math.max((p[0] - pts[i][0]) / HOUR, 1) > maxKmh);
    const keep = pts.filter((_, i) => {
      const before = tooFast[i - 1], after = tooFast[i];
      if (i === 0) return !(after && !tooFast[1]);
      if (i === pts.length - 1) return !(before && !tooFast[i - 2]);
      return !(before && after);
    });
    if (keep.length === pts.length) break;
    pts = keep;
  }
  return pts;
}

/**
 * TOPP CSV → [{ id, name, group, t0, pts: [hours since t0, lon, lat, …] }]. Tags that had come off
 * and were drifting are left out: they'd show currents, not animals.
 */
export function parseTags(csv) {
  const animals = new Map();
  for (const line of csv.split('\n')) {
    const [name, id, drifter, time, lon, lat] = line.split(',');
    const t = Date.parse(time);
    if (!id || drifter === '1' || !Number.isFinite(t) || !lon || !lat || !Number.isFinite(+lon) || !(Math.abs(+lat) <= 90)) continue;
    if (!animals.has(id)) animals.set(id, { name, pts: [] });
    animals.get(id).pts.push([t, r3(lon180(+lon)), r3(+lat)]);
  }
  const out = [];
  for (const [id, a] of animals) {
    const group = animalGroup(a.name);
    const pts = dropImpossible(a.pts.sort((x, y) => x[0] - y[0]), group === 'bird' ? 100 : 15);
    if (pts.length < 2) continue;
    const t0 = pts[0][0];
    out.push({ id, name: a.name, group, t0, pts: pts.flatMap(([t, lon, lat]) => [Math.round((t - t0) / HOUR), lon, lat]) });
  }
  return out;
}

// ---------------------------------------------------------------- sightings (iNaturalist)
export const SIGHTING_TAXA = { whales: 152871 /* Cetacea */, sharks: 551307 /* Selachii */ };
export const SIGHTING_DAYS = 14;
const INAT_FIELDS = '(id:!t,time_observed_at:!t,observed_on:!t,location:!t,public_positional_accuracy:!t,obscured:!t,quality_grade:!t,' +
  'place_guess:!t,user:(login:!t),taxon:(name:!t,preferred_common_name:!t),annotations:(controlled_attribute_id:!t,controlled_value_id:!t))';
/** One page, newest id first; `below` continues from the previous page. */
export function inatUrl(kind, from, to, below) {
  const q = new URLSearchParams({
    taxon_id: String(SIGHTING_TAXA[kind]), d1: from, d2: to, geo: 'true', captive: 'false', quality_grade: 'research,needs_id',
    per_page: '200', order_by: 'id', order: 'desc', fields: INAT_FIELDS, ...(below ? { id_below: String(below) } : {}),
  });
  return `https://api.inaturalist.org/v2/observations?${q}`;
}
/** → [id, lon, lat, time, common name, scientific name, blur km (0 = exact), observer, confirmed, dead, place] */
export function parseSightings(results) {
  const rows = [];
  for (const o of results ?? []) {
    const [lat, lon] = String(o.location ?? '').split(',').map(Number);
    // Some observers give only a date: use midday.
    const t = Date.parse(o.time_observed_at ?? `${o.observed_on}T12:00:00Z`);
    if (!o.location || ![lat, lon, t].every(Number.isFinite)) continue;
    rows.push([o.id, r3(lon), r3(lat), t, o.taxon?.preferred_common_name ?? null, o.taxon?.name ?? null,
      // Positions of threatened species are deliberately blurred by iNaturalist.
      o.obscured ? Math.max(1, Math.round((o.public_positional_accuracy ?? 28000) / 1000)) : 0,
      o.user?.login ?? null, o.quality_grade === 'research',
      // Annotation "Alive or Dead" (17) = "Dead" (19): mostly strandings and beach finds.
      (o.annotations ?? []).some((a) => a.controlled_attribute_id === 17 && a.controlled_value_id === 19), o.place_guess ?? null]);
  }
  return rows;
}

// ---------------------------------------------------------------- whale reports (Acartia)
export const ACARTIA_URL = 'https://acartia.io/api/v1/sightings/current';
export const REPORT_DAYS = 7;
/** → [id, lon, lat, time, type, group size or null, trusted, network, comment] without observers' names. */
export function parseReports(list) {
  const rows = [];
  for (const s of Array.isArray(list) ? list : []) {
    const t = Date.parse(`${String(s.created ?? '').replace(' ', 'T')}Z`); // UTC
    const lat = s.latitude == null ? NaN : +s.latitude, lon = s.longitude == null ? NaN : +s.longitude;
    if (!s.entry_id || ![t, lat, lon].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const raw = String(s.data_source_comments ?? '');
    const network = /^\s*\[([^\]]+)\]/.exec(raw)?.[1] ?? s.data_source_entity ?? null;
    // "[Orca Network] Orcas southbound (Jane Doe)": brackets credit a person, so none are kept.
    const comment = raw.replace(/^\s*\[[^\]]+\]\s*/, '').replace(/\s*\([^()]*(\)|$)/g, '').replace(/\s+/g, ' ').trim();
    rows.push([s.entry_id, r3(lon), r3(lat), t, s.type || 'Unspecified', +s.no_sighted > 0 ? +s.no_sighted : null, +s.trusted === 1, network, comment]);
  }
  return rows;
}
/** Group rows by UTC day: Map(day start → rows). */
export function byDay(rows) {
  const days = new Map();
  for (const r of rows) {
    const d = Math.floor(r[3] / DAY) * DAY;
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(r);
  }
  return days;
}
/** Union by id; the newer version of a report wins. Nothing already stored is dropped. */
export const mergeReports = (old, fresh) => [...new Map([...old, ...fresh].map((r) => [r[0], r])).values()].sort((a, b) => a[3] - b[3]);
