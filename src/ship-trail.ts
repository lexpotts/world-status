import { outline } from './feeds';
import type { RGBA } from './types';

// Where the clicked ship has been in the last three days, from positions this app saved.
type XY = [number, number];
export interface ShipTrail { mmsi: number; pieces: [number, number, number][][] }
let trail: ShipTrail | null = null;
export const setShipTrail = (t: ShipTrail | null) => { trail = t; };
export const shipTrail = (mmsi: unknown): XY[][] =>
  trail && trail.mmsi === mmsi ? trail.pieces.filter((p) => p.length > 1).flatMap((p) => outline(p.map((x): XY => [x[0], x[1]]), true)) : [];
export const TRAIL_COLOR: RGBA = [255, 255, 255, 200];
export function trailText(t: ShipTrail): string {
  const first = t.pieces[0]?.[0];
  return first ? `White line: where this app has heard it since ${new Date(first[2]).toISOString().slice(0, 16).replace('T', ' ')} UTC. Gaps are times it wasn’t heard.` : '';
}
