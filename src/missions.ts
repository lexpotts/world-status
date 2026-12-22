// Mission history for other worlds (no DOM): timeline segments, when to jump to for a mission,
// and where a rover was at a given time. The catalog itself is in shared/missions.mjs.
import { missionsFor, type Mission, type MissionKind } from '../shared/missions.mjs';

export type SegKind = 'orbit' | 'flyby' | 'cruise' | 'descent' | 'landed' | 'impact';
export interface Segment { kind: SegKind; from: number; to: number; label?: string }
export interface TimelineRow { mission: Mission; from: number; to: number; segments: Segment[]; jump: number }

/** Colors per mission kind: dots in the list, landers on the map. */
export const KIND_RGB: Record<MissionKind, [number, number, number]> = {
  orbiter: [90, 220, 255], flyby: [180, 160, 255], lander: [255, 200, 70], rover: [255, 150, 60],
  impactor: [255, 95, 95], probe: [120, 230, 160], crewed: [255, 255, 255],
};
export const KIND_LABEL: Record<MissionKind, string> = {
  orbiter: 'orbiter', flyby: 'flyby', lander: 'lander', rover: 'rover', impactor: 'impactor', probe: 'atmospheric probe', crewed: 'crewed',
};

const HOUR = 3600_000;
const ms = (iso: string | null, open = Infinity) => (iso == null ? open : Date.parse(iso));

/** Every mission to `body` as timeline segments (open-ended ones run to `now`). */
export function timeline(body: string, now = Date.now()): TimelineRow[] {
  return missionsFor(body).map(({ mission: m, from, to }) => {
    const segments: Segment[] = [
      ...(m.at ?? []).filter((a) => a.body === body).map((a): Segment => a.kind === 'flyby' && a.closest
        ? { kind: 'flyby', from: ms(a.closest), to: ms(a.closest), label: a.label }
        : { kind: a.kind, from: ms(a.from), to: Math.min(ms(a.to), now), label: a.label }),
      ...(m.sites ?? []).filter((s) => s.body === body && s.kind !== 'entry').map((s): Segment => ({ kind: s.kind as 'landed' | 'impact', from: ms(s.at), to: Math.min(ms(s.end), now), label: s.label })),
    ].sort((a, b) => a.from - b.from);
    return { mission: m, from, to: Math.min(to, now), segments, jump: jumpTime(segments, m.kind) };
  });
}

const SURFACE_MISSIONS = new Set<MissionKind>(['lander', 'rover', 'impactor', 'crewed']);
/**
 * The first moment worth seeing for a mission: for landers, rovers, impactors and crewed landings, the
 * landing or impact (an hour after, so it shows); for a probe, its descent; otherwise a flyby's closest
 * approach or the first day in orbit (an orbiter that ended in a crash jumps to its arrival). The time
 * control works in whole hours, so landings round up.
 */
export function jumpTime(segments: Segment[], kind?: MissionKind): number {
  const first = segments[0];
  if (!first) return Date.now();
  const s = segments.find((x) => x.kind === 'landed' || x.kind === 'impact');
  const other = segments.find((x) => x.kind !== 'landed' && x.kind !== 'impact');
  if (s && (!other || (kind && SURFACE_MISSIONS.has(kind)))) return Math.ceil((s.from + 1) / HOUR) * HOUR;
  const e = other ?? first;
  if (e.kind === 'flyby') return Math.floor(e.from / HOUR) * HOUR;
  if (e.kind === 'descent') return Math.ceil((e.from + HOUR / 2) / HOUR) * HOUR;
  return Math.ceil((e.from + 24 * HOUR) / HOUR) * HOUR;
}

/** "1976–1982", "1969", "2012–" (still there). */
export function fmtYears(from: number, to: number, now = Date.now()) {
  const y = (t: number) => new Date(t).getUTCFullYear();
  if (to >= now - 86400_000 && to !== from) return `${y(from)}–`;
  return y(from) === y(to) ? `${y(from)}` : `${y(from)}–${y(to)}`;
}

/** Axis for a set of rows: from the first year to now, whole years. */
export function axis(rows: TimelineRow[], now = Date.now()) {
  const y0 = Math.min(...rows.map((r) => new Date(r.from).getUTCFullYear()), new Date(now).getUTCFullYear());
  const from = Date.UTC(y0, 0, 1), to = now;
  const pos = (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from || 1)));
  // Tick years: about five labels whatever the span.
  const span = new Date(now).getUTCFullYear() - y0;
  const step = [1, 2, 5, 10, 20].find((s) => span / s <= 6) ?? 20;
  const ticks: { t: number; label: string }[] = [];
  for (let y = Math.ceil(y0 / step) * step; y <= new Date(now).getUTCFullYear(); y += step) ticks.push({ t: Date.UTC(y, 0, 1), label: String(y) });
  return { from, to, pos, ticks };
}

export type TraverseRow = [t: number, lon: number, lat: number, km: number | null];
/** A rover's path driven by time t, its position then, and distance driven so far. */
export function traverseAt(rows: TraverseRow[], t: number) {
  const done = rows.filter((r) => r[0] <= t);
  const last = done[done.length - 1];
  return { path: done.map((r): [number, number] => [r[1], r[2]]), at: last ? ([last[1], last[2]] as [number, number]) : null, km: last?.[3] ?? null };
}
