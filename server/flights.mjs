// What a flight number usually flies, and what an airframe is, from adsbdb.com (free, no key). Asked for one clicked aircraft at a
// time and kept only in memory: its route list may not be copied into other databases.
const R = 6371, RAD = Math.PI / 180;
export const km = ([x1, y1], [x2, y2]) => 2 * R * Math.asin(Math.sqrt(Math.sin(((y2 - y1) * RAD) / 2) ** 2 + Math.cos(y1 * RAD) * Math.cos(y2 * RAD) * Math.sin(((x2 - x1) * RAD) / 2) ** 2));

export const CALLSIGN = /^[A-Z0-9]{3,8}$/;
const port = (a) => (a && Number.isFinite(a.longitude) && Number.isFinite(a.latitude) ? { name: a.name, city: a.municipality, country: a.country_name, code: a.iata_code || a.icao_code, lon: a.longitude, lat: a.latitude } : null);
export function parseRoute(j) {
  const r = j?.response?.flightroute, from = port(r?.origin), to = port(r?.destination);
  return from && to ? { flight: r.callsign_iata || r.callsign, airline: r.airline?.name ?? null, from, via: port(r.midpoint), to } : null;
}
export function parseAirframe(j) {
  const a = j?.response?.aircraft;
  return a ? { type: [a.manufacturer, a.type].filter(Boolean).join(' ') || null, reg: a.registration || null, owner: a.registered_owner || null, country: a.registered_owner_country_name || null } : null;
}
/** Can an aircraft here be flying this route? Flight numbers get reused, so the listed route is sometimes the wrong one. */
export function fits(route, at) {
  const stops = [route.from, ...(route.via ? [route.via] : []), route.to].map((p) => [p.lon, p.lat]);
  return stops.slice(1).some((b, i) => km(stops[i], at) + km(at, b) <= km(stops[i], b) * 1.2 + 300);
}
