// Context overlays for other worlds: a lat/lon grid with equator, prime meridian and poles, a scale
// bar in the body's own kilometers, and the spacecraft that map it (positions from JPL Horizons).

export type TrackRow = [t: number, lon: number, lat: number, altKm: number];
/** `mission` and `period` are set for spacecraft from the mission catalog (not for fixed viewpoints such as Earth). */
export interface Craft { id: string; name: string; note: string; mission?: string; period?: string; track?: TrackRow[]; error?: string }

const AU_KM = 149597870.7;
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

/** Body radii (mean, km). */
export const RADIUS_KM: Record<string, number> = {
  sun: 695700, mercury: 2439.7, venus: 6051.8, moon: 1737.4, mars: 3389.5, jupiter: 69911, saturn: 58232, uranus: 25362, neptune: 24622, phobos: 11.08, deimos: 6.2,
  ceres: 469.7, vesta: 262.7, io: 1821.6, europa: 1560.8, ganymede: 2634.1, callisto: 2410.3,
  titan: 2574.7, enceladus: 252.1, mimas: 198.2, tethys: 531.1, dione: 561.4, rhea: 763.8, iapetus: 734.5, phoebe: 107, triton: 1353, 
  pluto: 1188.3, charon: 606.0,
};
export const EARTH_RADIUS_KM = 6371.0;

/** Where a spacecraft is at time t, interpolated along its track (longitude across the antimeridian). */
export function craftAt(track: TrackRow[], t: number): [number, number, number] | null {
  if (!track.length) return null;
  if (t <= track[0][0]) return [track[0][1], track[0][2], track[0][3]];
  for (let i = 1; i < track.length; i++) {
    const [t1, lo1, la1, a1] = track[i];
    if (t > t1) continue;
    const [t0, lo0, la0, a0] = track[i - 1];
    const f = (t - t0) / (t1 - t0 || 1);
    const dl = lon180(lo1 - lo0);
    return [lon180(lo0 + dl * f), la0 + (la1 - la0) * f, a0 + (a1 - a0) * f];
  }
  const l = track[track.length - 1];
  return [l[1], l[2], l[3]];
}

/** Split a track into past and future paths at time t. Paths crossing ±180° end and restart exactly there. */
export function trackPaths(track: TrackRow[], t: number) {
  const now = craftAt(track, t);
  const split = (rows: [number, number][]) => {
    const out: [number, number][][] = [];
    let cur: [number, number][] = [];
    for (const p of rows) {
      const a = cur[cur.length - 1];
      if (a && Math.abs(p[0] - a[0]) > 180) {
        const dl = lon180(p[0] - a[0]), edge = dl > 0 ? 180 : -180;
        const lat = a[1] + ((p[1] - a[1]) * (edge - a[0])) / dl;
        if (a[0] !== edge) cur.push([edge, lat]);
        if (cur.length > 1) out.push(cur);
        cur = p[0] === -edge ? [] : [[-edge, lat]];
      }
      cur.push(p);
    }
    if (cur.length > 1) out.push(cur);
    return out;
  };
  const here: [number, number][] = now ? [[now[0], now[1]]] : [];
  return {
    past: split([...track.filter((r) => r[0] < t).map((r): [number, number] => [r[1], r[2]]), ...here]),
    future: split([...here, ...track.filter((r) => r[0] > t).map((r): [number, number] => [r[1], r[2]])]),
  };
}

/** "302 km up", "5.9 million km", "0.97 AU". */
export function fmtDistance(km: number): string {
  if (km < 100_000) return `${Math.round(km).toLocaleString('en-US')} km up`;
  if (km < 0.05 * AU_KM) return `${(km / 1e6).toFixed(1)} million km`;
  return `${(km / AU_KM).toFixed(2)} AU`;
}

/** Group markers closer than `deg` so their labels don't pile up ("Earth, SDO, SOHO"). */
export function groupNearby<T extends { lon: number; lat: number; name: string }>(points: T[], deg = 2): { lon: number; lat: number; name: string; members: T[] }[] {
  const groups: { lon: number; lat: number; name: string; members: T[] }[] = [];
  for (const p of points) {
    const g = groups.find((x) => Math.abs(lon180(x.lon - p.lon)) < deg && Math.abs(x.lat - p.lat) < deg);
    if (g) { g.members.push(p); g.name = g.members.map((m) => m.name).join(', '); } else groups.push({ lon: p.lon, lat: p.lat, name: p.name, members: [p] });
  }
  return groups;
}

/** Which line each label goes on (0 = beside its point), so that labels of points close together sit under one another. */
export function labelRows(points: { lon: number; lat: number }[]): number[] {
  const rows: number[] = [];
  points.forEach((p, i) => {
    const taken = new Set(points.slice(0, i).flatMap((q, k) => (Math.abs(lon180(p.lon - q.lon)) < 35 && Math.abs(p.lat - q.lat) < 5 ? [rows[k]] : [])));
    let r = 0;
    while (taken.has(r)) r++;
    rows.push(r);
  });
  return rows;
}

/** Grid lines every `step`°, densified so they follow the sphere; equator and prime meridian flagged. */
export function gridLines(step = 30, maxLat = 85) {
  const lines: { path: [number, number][]; main: boolean }[] = [];
  for (let lat = -90 + step; lat < 90; lat += step) {
    const path: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 2) path.push([lon, lat]);
    lines.push({ path, main: lat === 0 });
  }
  for (let lon = -180; lon < 180; lon += step) {
    const path: [number, number][] = [];
    for (let lat = -maxLat; lat <= maxLat; lat += 2) path.push([lon, lat]);
    lines.push({ path, main: lon === 0 });
  }
  return lines;
}

/** Labels: longitudes along the equator, latitudes along the prime meridian, and the poles. */
export function gridLabels(step = 30) {
  const out: { lon: number; lat: number; text: string }[] = [];
  for (let lon = -180 + step; lon <= 180; lon += step) {
    out.push({ lon, lat: 0, text: lon === 0 ? '0°' : lon === 180 ? '180°' : `${Math.abs(lon)}°${lon > 0 ? 'E' : 'W'}` });
  }
  for (let lat = -90 + step; lat < 90; lat += step) if (lat) out.push({ lon: 0, lat, text: `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}` });
  out.push({ lon: 0, lat: 84, text: 'N pole ↑' }, { lon: 0, lat: -84, text: 'S pole ↓' });
  return out;
}

/** A scale bar: the longest round length (1, 2 or 5 × 10ⁿ km) that fits in `maxPx`. */
export function scaleBar(kmPerPx: number, maxPx = 100): { km: number; px: number; label: string } {
  const max = kmPerPx * maxPx;
  const p = 10 ** Math.floor(Math.log10(max));
  const km = [5, 2, 1].map((m) => m * p).find((v) => v <= max) ?? p;
  const label = km >= 1e6 ? `${km / 1e6} million km` : `${km.toLocaleString('en-US')} km`;
  return { km, px: km / kmPerPx, label };
}

/** Great-circle angle (radians) between two lon/lat points. */
export function angleBetween(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const s = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}
