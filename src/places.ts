// Official place names on other worlds (IAU, from the USGS Gazetteer; public/names, made by scripts/gen-small.py): which ones fit on screen, and search.
// No map drawing here; see main.ts.
import { NAME_COUNTS } from './small.gen';

export interface Place { name: string; lat: number; lon: number; km: number; kind: string; origin: string }
const lists = new Map<string, Place[]>(), asked = new Map<string, Promise<Place[]>>();
export const namedPlaces = (world: string) => NAME_COUNTS[world] ?? 0;
/** The list, once loaded; largest first. */
export const placesOn = (world: string): Place[] => lists.get(world) ?? [];
export function loadPlaces(world: string): Promise<Place[]> {
  if (!namedPlaces(world)) return Promise.resolve([]);
  let p = asked.get(world);
  if (!p) {
    p = fetch(`/names/${world}.json`).then(async (r) => {
      if (!r.ok) throw new Error(`names/${world}: HTTP ${r.status}`);
      const rows = ((await r.json()) as [string, number, number, number, string, string][]).map(([name, lat, lon, km, kind, origin]) => ({ name, lat, lon, km, kind, origin }));
      lists.set(world, rows);
      return rows;
    });
    p.catch(() => asked.delete(world)); // ask again next time
    asked.set(world, p);
  }
  return p;
}
/** The largest places whose labels fit without touching. `at` gives a place's spot on screen, or null if it's out of sight. */
export function fitPlaces(rows: Place[], at: (p: Place) => [number, number] | null, size: { width: number; height: number }, taken: [number, number, string][] = [], most = 40): { place: Place; x: number; y: number }[] {
  const boxes: [number, number, number, number][] = [], out: { place: Place; x: number; y: number }[] = [];
  const box = (x: number, y: number, name: string): [number, number, number, number] => [x - 10, y - 11, x + 16 + name.length * 6.5, y + 11];
  const add = (b: [number, number, number, number]) => { if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) return false; boxes.push(b); return true; };
  for (const [x, y, name] of taken) boxes.push(box(x, y, name));
  for (const place of rows) {
    if (out.length >= most) break;
    const p = at(place);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > size.width || p[1] > size.height) continue;
    if (add(box(p[0], p[1], place.name))) out.push({ place, x: p[0], y: p[1] });
  }
  return out;
}
/** Without accents or case, so "Aramazd" finds "Aramazd" and "Lofn" finds "Lófn". */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Names that start with the words first, then those that only contain them; larger ones first within each. */
export function findPlaces(rows: Place[], words: string, most = 8): Place[] {
  const w = plain(words.trim());
  if (!w) return [];
  const first: Place[] = [], other: Place[] = [];
  for (const p of rows) { const n = plain(p.name); if (n.startsWith(w)) first.push(p); else if (n.includes(w)) other.push(p); }
  return [...first, ...other].slice(0, most);
}
export const sizeText = (km: number) => (km <= 0 ? '' : km >= 10 ? `${Math.round(km).toLocaleString('en-US')} km across` : km >= 1 ? `${km.toFixed(1)} km across` : `${Math.round(km * 1000)} m across`);
/** How close to look: the place fills roughly a third of the view. */
export const placeZoom = (p: Place, radiusKm: number, maxzoom: number) => Math.max(1.5, Math.min(maxzoom + 0.5, Math.log2((2 * Math.PI * radiusKm) / Math.max(p.km, radiusKm / 200) / 1.6)));
