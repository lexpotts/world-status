import { LayerExtension } from '@deck.gl/core';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import {
  add, bowShock, cross, decimalYear, dipEquator, dipoleAxis, dipPole, dot, fieldAt, fromLonLat, magnetopause, outline, stream, toLonLatAlt,
  traceThrough, unit, windAt, type Vec, type Wind,
} from './geomagnetic';
import { subsolar } from './solar';
import type { Ctx, DeckDef, RGBA } from './types';
import { json } from './util';

// Earth's magnetic field lines, and the bubble (magnetosphere) they hold open in the solar wind.
// In Globe view both are drawn to scale in space around the planet.

/**
 * MapLibre's globe clips everything more than two Earth radii behind the planet's center; the tail
 * of the magnetosphere is ten times that. Pin such points to the far plane instead: still hidden by
 * the globe in front of them, just no longer cut off.
 */
class ReachFar extends LayerExtension {
  static extensionName = 'ReachFar';
  getShaders() { return { inject: { 'vs:#main-end': 'gl_Position.z = min(gl_Position.z, gl_Position.w * 0.99999);' } }; }
}
export const FAR = [new ReachFar()];
/** Marks and labels out in space keep their size in pixels: without this they shrink with distance, until names can't be read. */
class SameSize extends LayerExtension {
  static extensionName = 'SameSize';
  getShaders() { return { inject: { 'vs:DECKGL_FILTER_GL_POSITION': 'if (position.w > 0.0) position *= project.focalDistance / position.w;' } }; }
}
export const FAR_MARK = [new SameSize(), ...FAR];
// Drawn exactly as given ('open'): on a globe deck otherwise re-cuts paths along longitude and latitude,
// which throws lines that pass over a pole or the date line far off course.
// Lines face the camera (billboard); otherwise they're flat ribbons that vanish edge-on or from behind.
export const IN_SPACE = { depthWriteEnabled: false, cullMode: 'none' };
export const SPACE_LINE = { widthUnits: 'pixels' as const, billboard: true, _pathType: 'open' as const, extensions: FAR, parameters: IN_SPACE as any, jointRounded: true };

type LL = [number, number];
const rgb = (c: RGBA) => `rgb(${c[0]},${c[1]},${c[2]})`;
/** Cut a ground path where it crosses ±180°. */
export function splitDateLine(path: LL[]): LL[][] {
  const out: LL[][] = [];
  let cur: LL[] = [];
  for (const p of path) {
    const q = cur[cur.length - 1];
    if (q && Math.abs(p[0] - q[0]) > 180) {
      const side = q[0] > 0 ? 180 : -180, d = 360 - Math.abs(p[0] - q[0]), lat = q[1] + (p[1] - q[1]) * (d ? (180 - Math.abs(q[0])) / d : 0);
      cur.push([side, lat]);
      out.push(cur);
      cur = [[-side, lat]];
    }
    cur.push(p);
  }
  out.push(cur);
  return out.filter((x) => x.length > 1);
}

// ============================================================== field lines
/** How far out each set of lines crosses the magnetic equator (Earth radii from the center), and its color. */
const SHELLS: [number, RGBA][] = [
  [1.4, [255, 120, 90, 255]], [2, [255, 190, 90, 255]], [2.8, [190, 230, 110, 255]], [3.8, [90, 220, 190, 255]], [5, [90, 170, 255, 255]], [6.3, [170, 130, 255, 255]],
];
interface FieldLine { path: Vec[]; ground: LL[][]; color: RGBA; reach: number }
interface Pole { at: LL; name: string; note: string }
interface FieldData { year: number; lines: FieldLine[]; poles: Pole[]; equator: LL[] }
let fieldCache: FieldData | null = null;
/** The field drifts slowly: recomputed when the date moves by a tenth of a year. */
export function fieldLines(t: number): FieldData {
  const year = Math.round(decimalYear(t) * 10) / 10;
  if (fieldCache?.year === year) return fieldCache;
  const f = fieldAt(year), axis = dipoleAxis(f), e1 = unit(cross([0, 0, 1], axis)), e2 = cross(axis, e1);
  const lines: FieldLine[] = [];
  for (const [L, color] of SHELLS) for (let ml = 0; ml < 360; ml += 30) {
    const b = (ml * Math.PI) / 180;
    const pts = traceThrough(f, add([e1[0] * L * Math.cos(b), e1[1] * L * Math.cos(b), e1[2] * L * Math.cos(b)], e2, L * Math.sin(b))), path = pts.map(toLonLatAlt);
    lines.push({ path, ground: splitDateLine(path.map((p) => [p[0], p[1]])), color, reach: Math.max(...pts.map((p) => Math.hypot(...p))) });
  }
  const n = toLonLatAlt(axis), s = toLonLatAlt([-axis[0], -axis[1], -axis[2]]);
  const dip = 'A compass needle would stand straight up and down here. It wanders by up to tens of km a year.', geo = 'Axis of the bar magnet that best fits the whole field. Auroras ring this point.';
  fieldCache = {
    year, lines, equator: dipEquator(f),
    poles: [
      { at: dipPole(f, true), name: 'North magnetic pole', note: dip }, { at: dipPole(f, false), name: 'South magnetic pole', note: dip },
      { at: [n[0], n[1]], name: 'North geomagnetic pole', note: geo }, { at: [s[0], s[1]], name: 'South geomagnetic pole', note: geo },
    ],
  };
  return fieldCache;
}
const fade = (c: RGBA, a: number): RGBA => [c[0], c[1], c[2], a];
const EQUATOR: RGBA = [255, 255, 255, 150];

const field: DeckDef<{ t: number }> = {
  id: 'field-lines', name: 'Magnetic field lines', group: 'Space', kind: 'deck',
  desc: 'Earth’s magnetic field from the IGRF-14 reference model. In Globe view the lines arch through space to scale: zoom out to see them. Flat and Atlas show the ground beneath them. Also marks the magnetic poles and the magnetic equator. The outer lines are really squeezed on the day side and stretched on the night side by the solar wind, which this model leaves out.',
  source: { label: 'IAGA / NOAA NCEI IGRF-14', url: 'https://www.ncei.noaa.gov/products/international-geomagnetic-reference-field' },
  history: '1900 to 2030 (after 2025 it is a forecast).',
  legend: `<div class="chips">${SHELLS.map(([L, c]) => `<span><i style="background:${rgb(c)}"></i>${L}</span>`).join('')}<span>reach, Earth radii from center</span></div><div class="chips"><span><i style="background:#ff5f6d"></i>magnetic pole</span><span><i style="background:#ffffff"></i>magnetic equator</span></div>`,
  refreshMs: 24 * 3600_000,
  load: async (ctx) => ({ t: ctx.now.getTime() }),
  count: (d) => `year ${fieldLines(d.t).year.toFixed(1)}`,
  render: (d, ctx) => {
    const m = fieldLines(d.t);
    return [
      ctx.globe
        ? new PathLayer<FieldLine>({ id: 'field-lines:space', data: m.lines, getPath: (l) => l.path.flat(), getColor: (l) => fade(l.color, 190), getWidth: 1.5, ...SPACE_LINE })
        : new PathLayer<{ p: LL[]; c: RGBA }>({
          id: 'field-lines:ground', data: m.lines.flatMap((l) => l.ground.map((p) => ({ p, c: fade(l.color, 110) }))),
          getPath: (x) => x.p, getColor: (x) => x.c, getWidth: 1.2, widthUnits: 'pixels',
        }),
      new PathLayer<LL[]>({ id: 'field-lines:equator', data: [m.equator], getPath: (p) => p, getColor: EQUATOR, getWidth: 1.4, widthUnits: 'pixels' }),
      new ScatterplotLayer<Pole>({
        id: 'field-lines', data: m.poles, pickable: true, stroked: true, getPosition: (p) => p.at, getRadius: 5, radiusUnits: 'pixels',
        getFillColor: [255, 95, 109, 255], getLineColor: [255, 255, 255, 230], lineWidthMinPixels: 1.2,
      }),
    ];
  },
  atlas: function* (d) { for (const p of fieldLines(d.t).poles) yield { lon: p.at[0], lat: p.at[1], color: [255, 95, 109, 255], size: 3.5 }; },
  atlasLines: (d) => {
    const m = fieldLines(d.t);
    return [...m.lines.flatMap((l) => l.ground.map((coords) => ({ coords, color: fade(l.color, 110), width: 0.9 }))), { coords: m.equator, color: EQUATOR, width: 1.2 }];
  },
  tooltip: (p: Pole) => (p?.name ? `<b>${p.name}</b><br>${Math.abs(p.at[1]).toFixed(1)}°${p.at[1] >= 0 ? 'N' : 'S'} ${Math.abs(p.at[0]).toFixed(1)}°${p.at[0] >= 0 ? 'E' : 'W'}<br><span class="dim">${p.note}</span>` : null),
};

// ============================================================== the bubble
interface SpaceWx { wind: [number, number, number][]; mag: [number, number, number][] }
const TAIL = -28, UPSTREAM = 22, GEO = 6.61;
const PAUSE: RGBA = [90, 180, 255, 255], SHOCK: RGBA = [255, 170, 90, 255], WIND: RGBA = [255, 225, 140, 255];
interface SpaceLine { path: Vec[]; color: RGBA; width: number }

/** The bubble, the bow shock and the wind around them, as lines in space around the Earth. */
export function bubbleLines(w: Wind, now: Date): SpaceLine[] {
  const s = subsolar(now), sun = fromLonLat(s.lon, s.lat), e1 = unit(cross([0, 0, 1], sun)), e2 = cross(sun, e1);
  const at = (x: number, rho: number, az: number): Vec =>
    toLonLatAlt(add(add([sun[0] * x, sun[1] * x, sun[2] * x], e1, rho * Math.cos(az)), e2, rho * Math.sin(az)));
  const mp = outline((t) => magnetopause(w, t), TAIL), bs = outline((t) => bowShock(w, t), TAIL);
  const out: SpaceLine[] = [];
  const shell = (o: LL[], color: RGBA, ribs: number, width: number) => {
    for (let i = 0; i < ribs; i++) out.push({ path: o.map(([x, r]) => at(x, r, (i / ribs) * 2 * Math.PI)), color, width });
    for (let i = 10; i < o.length; i += 10) out.push({ path: Array.from({ length: 49 }, (_, k) => at(o[i][0], o[i][1], (k / 48) * 2 * Math.PI)), color, width: width * 0.8 });
  };
  shell(mp, fade(PAUSE, 190), 12, 1.5);
  shell(bs, fade(SHOCK, 70), 8, 1);
  for (const rho of [3, 10]) for (let i = 0; i < 6; i++) {
    const az = ((i + (rho === 10 ? 0.5 : 0)) / 6) * 2 * Math.PI, p = stream(mp, bs, rho, UPSTREAM, TAIL);
    out.push({ path: p.map(([x, r]) => at(x, r, az)), color: fade(WIND, 130), width: 1.2 });
    // Arrowheads, pointing downwind.
    for (let k = 8; k < p.length - 1; k += 24) {
      const [x, r] = p[k], [x1, r1] = p[k - 2], n = Math.hypot(x1 - x, r1 - r), ux = ((x1 - x) / n) * 0.9, ur = ((r1 - r) / n) * 0.9;
      out.push({ path: [at(x + ux - ur * 0.45, r + ur + ux * 0.45, az), at(x, r, az), at(x + ux + ur * 0.45, r + ur - ux * 0.45, az)], color: fade(WIND, 220), width: 1.6 });
    }
  }
  return out;
}

/** What the wind is doing to the bubble, in words. */
export function bubbleState(w: Wind): { squeeze: string; door: string } {
  const r = magnetopause(w, 0);
  return {
    squeeze: r < GEO ? 'Crushed: geostationary satellites on the day side are outside it' : r < 8.5 ? 'Squeezed by strong wind' : r < 11 ? 'About its usual size' : 'Swollen: the wind is weak',
    door: w.bz <= -10 ? 'Wide open: strong storm conditions if it lasts' : w.bz <= -5 ? 'Open: energy is pouring in, aurora likely' : w.bz < -1 ? 'Partly open' : w.bz <= 1 ? 'Neutral' : 'Mostly shut: the Sun’s field points the same way as ours',
  };
}
/** Side view to scale, Sun to the left. */
export function bubbleDiagram(w: Wind, now: Date) {
  const W = 260, S = W / (UPSTREAM + 36), H = 190, X = (x: number) => (UPSTREAM - x) * S, Y = (y: number) => H / 2 - y * S;
  const clip = -(W / S - UPSTREAM), mp = outline((t) => magnetopause(w, t), clip), bs = outline((t) => bowShock(w, t), clip);
  const pts = (o: LL[]) => o.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');
  const both = (o: LL[]) => pts([...o.slice().reverse(), ...o.map(([x, y]) => [x, -y] as LL)]);
  // The magnet leans toward or away from the Sun through the day and year.
  const s = subsolar(now), tilt = Math.asin(dot(dipoleAxis(fieldAt(decimalYear(now.getTime()))), fromLonLat(s.lon, s.lat)));
  const loops = [2, 3.5, 5, 6.5].flatMap((L) => [1, -1].map((side) => {
    const loop: LL[] = [];
    for (let a = -90; a <= 90; a += 3) {
      const m = (a * Math.PI) / 180, r = L * Math.cos(m) ** 2;
      if (r < 1) continue;
      const x = side * r * Math.cos(m), y = r * Math.sin(m);
      loop.push([x * Math.cos(tilt) + y * Math.sin(tilt), y * Math.cos(tilt) - x * Math.sin(tilt)]);
    }
    return loop;
  })).filter((loop) => loop.every(([x, y]) => Math.hypot(x, y) < magnetopause(w, Math.acos(Math.max(-1, Math.min(1, x / Math.hypot(x, y)))))));
  const flow = [1.5, 6, 11, 16].flatMap((rho) => { const o = stream(mp, bs, rho, UPSTREAM, clip); return [o, o.map(([x, y]) => [x, -y] as LL)]; });
  const line = (p: string, c: RGBA, width: number, extra = '') => `<polyline points="${p}" fill="none" stroke="${rgb(c)}" stroke-width="${width}" ${extra}/>`;
  const nose = magnetopause(w, 0);
  return `<svg class="bubble" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Side view of the magnetic bubble, Sun to the left">
    <defs><marker id="wind-tip" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L6 3L0 6z" fill="${rgb(WIND)}"/></marker></defs>
    <polygon points="${both(mp)}" fill="${rgb(PAUSE)}" fill-opacity="0.12"/>
    ${flow.map((o) => line(pts(o), WIND, 0.8, 'stroke-opacity="0.55"') + line(pts(o.slice(0, 9)), WIND, 0.8, 'marker-end="url(#wind-tip)"')).join('')}
    ${line(both(bs), SHOCK, 1.2, 'stroke-dasharray="4 3"')}${line(both(mp), PAUSE, 1.8)}
    ${loops.map((l) => line(pts(l), [150, 235, 200, 255], 0.9, 'stroke-opacity="0.8"')).join('')}
    <circle cx="${X(0)}" cy="${Y(0)}" r="${S}" fill="#27507a"/><path d="M${X(0)} ${Y(1)}A${S} ${S} 0 0 0 ${X(0)} ${Y(-1)}z" fill="#9fd4ff"/>
    <circle cx="${X(GEO)}" cy="${Y(0)}" r="1.8" fill="#fff"/><text x="4" y="11">← Sun</text>
    <text x="${X(nose) + 4}" y="${Y(0) + 3}" fill="${rgb(PAUSE)}">${nose.toFixed(1)}</text>
  </svg>`;
}

const bubble: DeckDef<SpaceWx> = {
  id: 'magnetosphere', name: 'Magnetic bubble & solar wind', group: 'Space', kind: 'deck',
  desc: 'The magnetosphere: the cavity Earth’s field holds open in the solar wind, sized by the wind measured upstream and timed for its arrival (about an hour later). Drawn to scale around the globe, with a side-view card. The shapes come from formulas fitted to satellite crossings, not a direct picture; the flow lines are simplified.',
  source: { label: 'NOAA SWPC solar wind; Shue 1998, Jelínek 2012 models', url: 'https://www.swpc.noaa.gov/products/real-time-solar-wind' },
  history: 'The last few days from NOAA; older times only where the relay was recording solar wind.',
  legend: `<div class="chips"><span><i style="background:${rgb(PAUSE)}"></i>edge of the bubble</span><span><i style="background:${rgb(SHOCK)}"></i>bow shock</span><span><i style="background:${rgb(WIND)}"></i>solar wind</span></div>`,
  refreshMs: 5 * 60_000, tickMs: 60_000, timeAware: true,
  load: (ctx) => json(`/api/spaceweather${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d, now) => { const last = [...d.wind].reverse().find((w) => w[0] <= now && now - w[0] < 2 * 3600_000); return last ? `${Math.round(last[1])} km/s upstream` : 'no data'; },
  render: (d, ctx) => {
    const w = ctx.globe ? windAt(d.wind, d.mag, ctx.now.getTime()) : null;
    if (!w) return null; // a bubble tens of Earth radii long means nothing on a flat map
    return new PathLayer<SpaceLine>({ id: 'magnetosphere', data: bubbleLines(w, ctx.now), getPath: (l) => l.path.flat(), getColor: (l) => l.color, getWidth: (l) => l.width, ...SPACE_LINE });
  },
  card: (d, ctx) => bubbleCard(d, ctx),
};
function bubbleCard(d: SpaceWx, ctx: Ctx) {
  const w = windAt(d.wind, d.mag, ctx.now.getTime());
  if (!w) return '<h4>Magnetic bubble</h4><p class="dim small">No solar wind measurement for this moment, so its size isn’t known.</p>';
  const s = bubbleState(w), r = magnetopause(w, 0);
  return `<h4>Magnetic bubble ${ctx.globe ? '<button class="link" data-act="bubble-view">see it from the side</button>' : ''}</h4>
    ${bubbleDiagram(w, ctx.now)}
    <div class="kv"><span>Edge toward the Sun</span><b>${r.toFixed(1)} Earth radii · ${(Math.round((r * 6371.2) / 1000) * 1000).toLocaleString('en-US')} km</b></div>
    <div class="kv"><span>Wind pressure</span><b>${w.pressure.toFixed(1)} nPa (${Math.round(w.speed)} km/s)</b></div>
    <div class="kv"><span>Sun’s field, north–south</span><b>${w.bz > 0 ? '+' : ''}${w.bz.toFixed(1)} nT</b></div>
    <p class="small">${s.squeeze}.<br>Door to the solar wind: ${s.door[0].toLowerCase()}${s.door.slice(1)}.</p>
    <p class="dim small">Measured ${new Date(w.t).toISOString().slice(11, 16)}, arrived about ${new Date(w.arrives).toISOString().slice(11, 16)} UTC. White dot: geostationary satellites (6.6).${ctx.globe ? '' : ' Drawn around the planet in Globe view.'}</p>`;
}
/** Camera for the whole bubble: far out over the dusk side, turned so the Sun is straight to the left. */
export const sideView = (now: Date): { center: LL; zoom: number; bearing: number } => {
  const s = subsolar(now);
  return { center: [((s.lon + 90 + 540) % 360) - 180, 0], zoom: -2, bearing: s.lat };
};

export const MAGNETIC_LAYERS: DeckDef[] = [field, bubble];
