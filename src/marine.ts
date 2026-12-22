import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { SPECIES } from './animals';
import type { Ctx, DeckDef, RGBA } from './types';
import { esc, fmt, json } from './util';

// Tagged animals (published research archives, not live) and sightings of marine life by people.
// No open feed of live tag positions was found; see "Animal tracking sources" in docs/NOTES.md.

const HOUR = 3600_000, DAY = 24 * HOUR;
const rgba = (hex: string, a: number): RGBA => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(a) as RGBA;
const chip = (color: string, label: string) => `<span><i style="background:${color}"></i>${label}</span>`;
const ring = (label: string) => `<span><i style="box-shadow:inset 0 0 0 1.5px #cfd8dc"></i>${label}</span>`;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const ago = (ms: number) => (ms < HOUR ? `${Math.max(0, Math.round(ms / 60_000))} min ago` : ms < 2 * DAY ? `${Math.round(ms / HOUR)} h ago` : `${Math.round(ms / DAY)} d ago`);

// ============================================================== tagged animals
export interface Tagged {
  id: string; name: string; group: string; t0: number;
  /** [hours since t0, lon, lat, …] */
  pts: number[];
  /** Key of TAG_SOURCES; unset = TOPP. */
  src?: string;
  /** What the researchers call it. */
  called?: string;
  /** The source gives no time of day; positions are filed at noon UTC. */
  dateOnly?: boolean;
}
interface TagData { animals: Tagged[]; /** Sources the relay is still downloading, or couldn't. */ missing?: string[] }
const TAG_SOURCES: Record<string, { credit: string; url: string }> = {
  topp: { credit: 'TOPP / Stanford, via NOAA CoastWatch', url: 'https://coastwatch.pfeg.noaa.gov/erddap/tabledap/gtoppAT.html' },
  deltatrack: { credit: 'DELTATRACK, Research Institute for Nature and Forest (INBO), CC0', url: 'https://doi.org/10.5281/zenodo.22102508' },
  vultures: { credit: 'Peshev H (2026), Fund for Wild Flora and Fauna, via GBIF, CC BY 4.0; reduced to one position a day', url: 'https://doi.org/10.15468/uarkf5' },
};
const sourceOf = (a: Tagged) => TAG_SOURCES[a.src ?? 'topp'] ?? TAG_SOURCES.topp;
const tagNo = (a: Tagged) => a.id.replace(/^.*:/, '');
type XY = [number, number];

const GROUPS: Record<string, [string, string]> = {
  shark: ['#ff7a59', 'sharks & rays'], whale: ['#5ab4ff', 'whales'], seal: ['#e8c46a', 'seals & sea lions'], turtle: ['#63d68b', 'turtles'],
  bird: ['#f3f3f3', 'birds'], fish: ['#c39bff', 'fish'], squid: ['#ff8ad1', 'squid'],
};
const groupColor = (g: string) => (GROUPS[g] ?? GROUPS.fish)[0];

const TRAIL_DAYS = 30;
/** A longer silence than this is a gap: no position is claimed inside it and no line is drawn across it. */
const MAX_GAP_H = 10 * 24;

export const endOf = (a: Tagged) => a.t0 + a.pts[a.pts.length - 3] * HOUR;
/** The whole track, broken at long gaps and cut at ±180° (the globe would draw that step the long way round). */
export function trackPieces(a: Tagged, fromH = -Infinity, toH = Infinity): XY[][] {
  const out: XY[][] = [];
  let cur: XY[] = [], last = NaN;
  for (let i = 0; i < a.pts.length; i += 3) {
    const h = a.pts[i];
    if (h < fromH || h > toH) continue;
    if (h - last > MAX_GAP_H) { out.push(cur); cur = []; }
    const p: XY = [a.pts[i + 1], a.pts[i + 2]], prev = cur[cur.length - 1];
    if (prev && Math.abs(p[0] - prev[0]) > 180) {
      const side = Math.sign(prev[0]) * 180, step = 360 - Math.abs(p[0] - prev[0]);
      const lat = prev[1] + (p[1] - prev[1]) * (step ? (180 - Math.abs(prev[0])) / step : 0);
      cur.push([side, lat]);
      out.push(cur);
      cur = [[-side, lat]];
    }
    cur.push(p);
    last = h;
  }
  out.push(cur);
  return out.filter((p) => p.length > 1);
}
/** Where the animal was at `t` (straight line between fixes), or null if the tag wasn't reporting. */
export function tagAt(a: Tagged, t: number): XY | null {
  const h = (t - a.t0) / HOUR, p = a.pts;
  if (h < 0 || h > p[p.length - 3]) return null;
  let i = 0;
  while (i + 3 < p.length && p[i + 3] <= h) i += 3;
  if (i + 3 >= p.length) return [p[i + 1], p[i + 2]];
  const gap = p[i + 3] - p[i];
  if (gap > MAX_GAP_H) return null;
  const f = gap ? (h - p[i]) / gap : 0;
  const dLon = ((p[i + 4] - p[i + 1] + 540) % 360) - 180; // the short way, also across the antimeridian
  return [((p[i + 1] + dLon * f + 540) % 360) - 180, p[i + 2] + (p[i + 5] - p[i + 2]) * f];
}

let tagCache: Promise<TagData> | null = null;
/** The selected time if any animal was reporting then; otherwise null, and every track is shown at once. */
const tagTime = (d: TagData, ctx: Ctx) => {
  const t = ctx.time?.getTime();
  return t != null && active(d, t).length ? t : null;
};
interface Piece { a: Tagged; path: XY[] }
let allCache: { d: TagData; pieces: Piece[] } | null = null;
function allPieces(d: TagData) {
  if (allCache?.d !== d) allCache = { d, pieces: d.animals.flatMap((a) => trackPieces(a).map((path) => ({ a, path }))) };
  return allCache!.pieces;
}
/** Animals reporting at `t`, with the trail behind each one. */
export function activeTags(animals: Tagged[], t: number) {
  return animals.flatMap((a) => {
    const at = tagAt(a, t);
    if (!at) return [];
    // The current position counts as one more fix, so the trail ends at the animal.
    const h = (t - a.t0) / HOUR, before: number[] = [];
    for (let i = 0; i < a.pts.length && a.pts[i] < h; i += 3) before.push(a.pts[i], a.pts[i + 1], a.pts[i + 2]);
    const trail = trackPieces({ ...a, pts: [...before, h, ...at] }, h - TRAIL_DAYS * 24, h);
    return [{ a, at, trail }];
  });
}
let activeCache: { d: TagData; t: number; rows: ReturnType<typeof activeTags> } | null = null;
function active(d: TagData, t: number) {
  if (activeCache?.d !== d || activeCache.t !== t) activeCache = { d, t, rows: activeTags(d.animals, t) };
  return activeCache!.rows;
}
export const tagSummary = (a: Tagged) => `<b>${esc(a.name)}</b> <span class="dim">${a.called && a.called !== tagNo(a) ? `“${esc(a.called)}” · ` : ''}tag ${esc(tagNo(a))}</span><br>tracked ${day(a.t0)} to ${day(endOf(a))}<br>` +
  `<span class="dim">${fmt(a.pts.length / 3)} positions, about one a day</span>`;

/** The last position actually received up to `t`. */
export function lastFix(a: Tagged, t: number): { t: number; at: XY } | null {
  for (let i = a.pts.length - 3; i >= 0; i -= 3) {
    if (a.t0 + a.pts[i] * HOUR <= t) return { t: a.t0 + a.pts[i] * HOUR, at: [a.pts[i + 1], a.pts[i + 2]] };
  }
  return null;
}
const dayEnd = (t: number) => Math.floor(t / DAY) * DAY + DAY - 1;
/** Was the tag in use on the UTC day of `t`? */
const trackedOn = (a: Tagged, t: number) => dayEnd(t) >= a.t0 && t - (t % DAY) <= endOf(a);
/** Straight lines between fixes, leaving out long silences. */
export function trackKm(a: Tagged) {
  let km = 0;
  const p = a.pts, r = Math.PI / 180;
  for (let i = 3; i < p.length; i += 3) {
    if (p[i] - p[i - 3] > MAX_GAP_H) continue;
    const h = Math.sin(((p[i + 2] - p[i - 1]) * r) / 2) ** 2 + Math.cos(p[i - 1] * r) * Math.cos(p[i + 2] * r) * Math.sin(((p[i + 1] - p[i - 2]) * r) / 2) ** 2;
    km += 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return km;
}
const where = ([lon, lat]: XY) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
const stamp = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Details of one animal: where it was at the selected time, at the end of that day, and last of all. */
export function tagCard(a: Tagged, time: number | null) {
  const species = SPECIES[a.name], end = endOf(a), last = lastFix(a, end)!;
  const moment = (t: number) => (a.dateOnly ? `${day(t)}, time not given` : stamp(t));
  const place = (at: XY) => `<button class="link" data-act="go" data-lon="${at[0]}" data-lat="${at[1]}" title="Show on the map">${where(at)}</button>`;
  const row = (label: string, value: string, note = '') => `<div><span class="dim">${label}</span><span>${value}${note ? `<br><small class="dim">${note}</small>` : ''}</span></div>`;
  let then = '';
  if (time != null && trackedOn(a, time)) {
    const at = tagAt(a, time), eod = lastFix(a, dayEnd(time));
    then = row(`At ${new Date(time).toISOString().slice(11, 16)}`, at ? place(at) : 'not known', at ? `estimated between ${a.dateOnly ? 'daily' : 'received'} positions` : 'too long between signals to estimate') +
      (eod ? row(a.dateOnly ? 'That day' : 'End of day', place(eod.at), day(eod.t) === day(time) ? (a.dateOnly ? 'time of day not given' : `received ${stamp(eod.t)}`) : `nothing received that day; last heard ${moment(eod.t)}`) : '');
  } else if (time != null) then = `<p class="hint">This animal wasn’t being tracked on ${day(time)}.</p>`;
  const days = Math.max(1, Math.round((end - a.t0) / DAY));
  return `<b>${esc(a.name)}</b>${species ? ` <i class="dim">${esc(species[0])}</i>` : ''}${species ? `<p class="about">${esc(species[1])}</p>` : ''}` +
    `<div class="animal-rows">${then}${row('Last known', place(last.at), `${moment(end)}, the last position in the data`)}` +
    row('Tracked', `${day(a.t0)} to ${day(end)}`, `${fmt(days)} day${days === 1 ? '' : 's'} · ${fmt(a.pts.length / 3)} positions`) +
    row('Traveled', `about ${fmt(Math.round(trackKm(a)))} km`, 'straight lines between positions') +
    (a.called && a.called !== tagNo(a) ? row('Name', esc(a.called)) : '') + row('Tag', esc(tagNo(a))) + row('Data', esc(sourceOf(a).credit)) + '</div>' +
    (time == null || day(time) !== day(end) ? `<button class="link" data-act="time" data-t="${end}">Go to its last day (${day(end)})</button>` : '');
}
export const tagLinks = (a: Tagged): [string, string][] => [
  ...(SPECIES[a.name] ? [['About this species', `https://en.wikipedia.org/wiki/${SPECIES[a.name][0].replace(/ /g, '_')}`] as [string, string]] : []),
  ['Data source', sourceOf(a).url],
];

const tags: DeckDef<TagData> = {
  id: 'tags', name: 'Tagged animals (2002–2026)', group: 'Marine life', kind: 'deck',
  desc: 'Satellite-tag tracks of sharks, whales, seals, turtles, seabirds and fish, mostly in the Pacific (2002 to March 2021), gulls from a Dutch colony (2020 to 2025) and seven griffon vultures around Serbia (2020 to March 2026). Not live. ' +
    'Pick a date to see who was reporting then, with a 30-day trail; when nobody was, all tracks are drawn together. Click a trail or dot for details about that animal. Positions can be off by several km.',
  source: { label: 'TOPP / Stanford via NOAA CoastWatch; INBO DELTATRACK; Fund for Wild Flora and Fauna via GBIF', url: TAG_SOURCES.topp.url },
  history: 'June 2002 to March 2026. Busiest 2003–2010; from March 2021 only the gulls and vultures.',
  refreshMs: 5 * 60_000, // only matters while the relay is still downloading a source
  legend: `<div class="chips">${Object.values(GROUPS).map(([c, l]) => chip(c, l)).join('')}<span>clicked animal: ● end of day</span>${ring('last known')}</div>`,
  load: () => (tagCache ??= json<TagData>('/api/tags').then((d) => { if (d.missing?.length) tagCache = null; return d; }, (e) => { tagCache = null; throw e; })),
  count: (d) => `${fmt(d.animals.length)} animals in the archive${d.missing?.length ? ' (more on the way)' : ''}`,
  render: (d, ctx) => {
    const t = tagTime(d, ctx);
    const chosen = ctx.selection?.layer === 'tags' ? d.animals.find((a) => a.id === ctx.selection!.id) : undefined;
    const click = ({ object }: any) => { if (object) ctx.select('tags', object.a.id); return true; };
    const line = { getPath: (p: Piece) => p.path, widthUnits: 'pixels' as const };
    const highlight = chosen && new PathLayer<Piece>({
      id: 'tags-selected', data: trackPieces(chosen).map((path) => ({ a: chosen, path })), ...line, getColor: [255, 255, 255, 230], getWidth: 2.5,
    });
    // The clicked animal: a solid dot at its last fix of the selected day, a ring where it was last heard.
    const eod = chosen && ctx.time && trackedOn(chosen, ctx.time.getTime()) ? lastFix(chosen, dayEnd(ctx.time.getTime())) : null;
    const spots = chosen && new ScatterplotLayer<{ at: XY; end: boolean }>({
      id: 'tags-spots', data: [...(eod ? [{ at: eod.at, end: false }] : []), { at: lastFix(chosen, endOf(chosen))!.at, end: true }],
      stroked: true, radiusUnits: 'pixels', lineWidthUnits: 'pixels', getLineWidth: 2,
      getPosition: (s) => s.at, getRadius: (s) => (s.end ? 9 : 5),
      getFillColor: (s) => [255, 255, 255, s.end ? 0 : 255], getLineColor: (s) => (s.end ? [255, 255, 255, 255] : [10, 15, 25, 255]),
    });
    if (t == null) {
      return [
        new PathLayer<Piece>({ id: 'tags:all', data: allPieces(d), ...line, pickable: true, onClick: click, getColor: (p) => rgba(groupColor(p.a.group), 90), getWidth: 1.2 }),
        ...(highlight ? [highlight, spots!] : []),
      ];
    }
    const rows = active(d, t);
    return [
      ...(highlight ? [highlight] : []),
      new PathLayer<Piece>({
        id: 'tags:trail', pickable: true, onClick: click, data: rows.flatMap((r) => r.trail.map((path) => ({ a: r.a, path }))), ...line,
        getColor: (p) => rgba(groupColor(p.a.group), 170), getWidth: 1.8,
      }),
      new ScatterplotLayer<(typeof rows)[number]>({
        id: 'tags', data: rows, pickable: true, stroked: true, onClick: click,
        getPosition: (r) => r.at, getRadius: 4.5, radiusUnits: 'pixels',
        getFillColor: (r) => rgba(groupColor(r.a.group), 255), getLineColor: [10, 15, 25, 255], lineWidthMinPixels: 1,
      }),
      ...(spots ? [spots] : []),
    ];
  },
  atlas: function* (d, ctx) {
    const t = tagTime(d, ctx);
    if (t != null) for (const r of active(d, t)) yield { lon: r.at[0], lat: r.at[1], color: rgba(groupColor(r.a.group), 255), size: 3 };
  },
  atlasLines: (d, ctx) => {
    const t = tagTime(d, ctx);
    return t == null
      ? allPieces(d).map((p) => ({ coords: p.path, color: rgba(groupColor(p.a.group), 90), width: 0.8 }))
      : active(d, t).flatMap((r) => r.trail.map((coords) => ({ coords, color: rgba(groupColor(r.a.group), 170), width: 1.3 })));
  },
  tooltip: (o) => (o?.a ? `${tagSummary(o.a)}<br><span class="dim">click for details and the whole track</span>` : null),
};

// ============================================================== sightings (iNaturalist)
/** [id, lon, lat, time, common name, scientific name, blur km (0 = exact), observer, confirmed, dead, place] */
export type Sighting = [number, number, number, number, string | null, string | null, number, string | null, boolean, boolean, string | null];
interface Sightings { rows: Sighting[]; total: number; truncated: boolean }
const DEAD = '#8d99a6';

export function sightingTip(s: Sighting, now: number) {
  const name = s[4] ?? s[5] ?? 'Unidentified';
  return `<b>${esc(name)}</b>${s[5] && s[5] !== name ? ` <i class="dim">${esc(s[5])}</i>` : ''}<br>${s[9] ? 'found dead · ' : ''}${ago(now - s[3])}${s[10] ? ` · ${esc(s[10])}` : ''}<br>` +
    `<span class="dim">${s[8] ? 'identification confirmed by others' : 'identification not confirmed yet'}` +
    `${s[6] ? `<br>position hidden on purpose, within about ${fmt(s[6])} km` : ''}${s[7] ? `<br>seen by ${esc(s[7])}` : ''} · click for the record</span>`;
}
function sightingLayer(kind: 'whales' | 'sharks', color: string, name: string, desc: string): DeckDef<Sightings> {
  const id = `sightings-${kind}`;
  const tint = (s: Sighting, now: number) => rgba(s[9] ? DEAD : color, now - s[3] < 3 * DAY ? 255 : 150);
  return {
    id, name, group: 'Marine life', kind: 'deck',
    desc: `${desc} Photographed and reported by people in the 14 days up to the selected time, so dots show where people look as much as where animals are. These are single sightings, not tracks.`,
    source: { label: 'iNaturalist', url: 'https://www.inaturalist.org/' },
    history: 'Any past date; recent weeks keep filling in as people upload.',
    legend: `<div class="chips">${chip(color, 'seen alive or not stated')}${chip(DEAD, 'found dead')}${ring('position blurred to protect the species')}<span>faint = over 3 days old</span></div>`,
    refreshMs: HOUR,
    load: (ctx) => json(`/api/sightings?kind=${kind}${ctx.time ? `&time=${ctx.time.toISOString()}` : ''}`),
    count: (d) => `${fmt(d.rows.length)} sightings${d.truncated ? ` (newest of ${fmt(d.total)})` : ''}`,
    render: (d, ctx) => {
      const now = ctx.now.getTime(), trigger = Math.floor(now / HOUR);
      return new ScatterplotLayer<Sighting>({
        id, data: d.rows, pickable: true, stroked: true,
        getPosition: (s) => [s[1], s[2]], getRadius: 5, radiusUnits: 'pixels', lineWidthMinPixels: 1.5,
        getFillColor: (s) => { const c = tint(s, now); return [c[0], c[1], c[2], s[6] ? 25 : c[3] * 0.7]; },
        getLineColor: (s) => tint(s, now), updateTriggers: { getFillColor: trigger, getLineColor: trigger },
        onClick: ({ object }) => object && window.open(`https://www.inaturalist.org/observations/${object[0]}`, '_blank', 'noopener'),
      });
    },
    atlas: function* (d, ctx) { for (const s of d.rows) yield { lon: s[1], lat: s[2], color: tint(s, ctx.now.getTime()), size: 2.5 }; },
    tooltip: (s, _d, now) => (s ? sightingTip(s, now) : null),
  };
}

// ============================================================== whale reports (Acartia)
/** [id, lon, lat, time, type, group size, trusted, network, comment] */
export type Report = [string, number, number, number, string, number | null, boolean, string | null, string];
const REPORT_COLORS: [RegExp, string, string][] = [
  [/southern resident/i, '#ff5fa2', 'Southern Resident orcas'], [/orca|killer/i, '#ffffff', 'other orcas'], [/gr[ae]y/i, '#b0bec5', 'gray whales'],
  [/humpback/i, '#5ab4ff', 'humpbacks'], [/./, '#ffd166', 'other or not stated'],
];
export const reportColor = (type: string) => REPORT_COLORS.find(([re]) => re.test(type))?.[1] ?? '#ffd166';
const reports: DeckDef<{ rows: Report[] }> = {
  id: 'whale-reports', name: 'Whale pods (US Pacific Northwest)', group: 'Marine life', kind: 'deck',
  desc: 'Orca pods and other whales reported around the Salish Sea in the 7 days up to the selected time, often within the hour. One pod is usually reported many times as it travels, so dots are reports, not separate groups.',
  source: { label: 'Acartia data cooperative (Orca Network, Orcasound, Conserve.io)', url: 'https://acartia.io/' },
  history: 'Recorded by this app since 12 Dec 2026.', historyStart: '2026-12-12T00:00:00Z',
  legend: `<div class="chips">${REPORT_COLORS.map(([, c, l]) => chip(c, l)).join('')}<span>size = animals reported</span><span>faint = over a day old</span></div>`,
  refreshMs: 15 * 60_000,
  load: (ctx) => json(`/api/whale-reports${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d) => `${fmt(d.rows.length)} reports`,
  render: (d, ctx) => {
    const now = ctx.now.getTime(), trigger = Math.floor(now / HOUR);
    const alpha = (r: Report) => (now - r[3] < DAY ? 240 : 100);
    return new ScatterplotLayer<Report>({
      id: 'whale-reports', data: d.rows, pickable: true, stroked: true,
      getPosition: (r) => [r[1], r[2]], getRadius: (r) => 3.5 + Math.min(7, Math.sqrt(r[5] ?? 1)), radiusUnits: 'pixels', lineWidthMinPixels: 1,
      getFillColor: (r) => rgba(reportColor(r[4]), alpha(r) * 0.6), getLineColor: (r) => rgba(reportColor(r[4]), alpha(r)),
      updateTriggers: { getFillColor: trigger, getLineColor: trigger },
    });
  },
  atlas: function* (d, ctx) { for (const r of d.rows) yield { lon: r[1], lat: r[2], color: rgba(reportColor(r[4]), ctx.now.getTime() - r[3] < DAY ? 240 : 100), size: 3 }; },
  tooltip: (r: Report, _d, now) => (r ? `<b>${esc(r[4] === 'Unspecified' ? 'Whale (species not stated)' : r[4])}</b>${r[5] ? ` · ${r[5]} reported` : ''}<br>${ago(now - r[3])}${r[8] ? `<br>${esc(r[8])}` : ''}` +
    `<br><span class="dim">${esc(r[7] ?? 'Acartia')}${r[6] ? '' : ' · not verified'}</span>` : null),
};

export const MARINE_LAYERS: DeckDef[] = [
  tags,
  sightingLayer('whales', '#5ab4ff', 'Whale & dolphin sightings', 'Whales, dolphins and porpoises worldwide, including strandings.'),
  sightingLayer('sharks', '#ff7a59', 'Shark sightings', 'Sharks worldwide: seen by divers and swimmers, caught, or washed up.'),
  reports,
];
