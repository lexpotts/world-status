// What only Jupiter has data for: auroras and the spots its moons light in them, the cyclones around its poles, and its magnetic
// bubble. Data is baked by scripts/gen-jupiter-extras.py. No map drawing here; see planetDeckLayers in main.ts.
import { BUBBLE_LEGEND, bubbleDrawing } from './bubble';
import { outline } from './geomagnetic';
import { footprints, link, makeField, type Drawing, type Extra, type Giant, type LL } from './giants';
import { JRM33_ROWS } from './jupiter.gen';
import { CYCLONES, EDGE_DAYS, EDGE_DOTS, EDGE_NOSE, FLARE, SHOCK_DOTS, SPOTS } from './jupiter-extras.gen';
import { splitDateLine } from './magnetosphere';

type RGBA4 = [number, number, number, number];
const DAY = 86400_000, RJ_KM = 71492;
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
const fmtDay = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const jump = (t: number, text: string) => `<button class="link" data-jump="${t}">${text}</button>`;
const ZENODO = (id: number) => `https://zenodo.org/records/${id}`;

// ---------------------------------------------------------------- auroras
/**
 * How far out the field lines under the main auroras reach in the JRM33 model. The real lines are stretched farther by gas the model
 * leaves out, so this is chosen to fit: it lands within 1° of the reference oval of the south measured by Hubble. The same reach is used in the north.
 */
export const MAIN_REACH = 17;
let rings: [LL[], LL[]] | null = null;
export const mainRings = () => (rings ??= footprints(makeField(JRM33_ROWS, 2021), MAIN_REACH, 120));
const GLOW: RGBA4 = [150, 90, 255, 70], LINE: RGBA4 = [215, 170, 255, 210];
export const MOON_COLORS: Record<string, RGBA4> = { Io: [255, 226, 110, 255], Europa: [150, 215, 255, 255], Ganymede: [255, 170, 120, 255] };
type Spot = [number, number, number];
/** Where a moon's spot is when the moon is over a longitude; null where the track was never seen. */
export function spotAt(moon: string, half: 'N' | 'S', moonLon: number): LL | null {
  const rows: Spot[] = SPOTS[moon]?.[half] ?? [], off = (r: Spot) => lon180(moonLon - r[0]);
  const a = rows.find((r) => off(r) >= 0 && off(r) < 5), b = rows.find((r) => off(r) < 0 && off(r) >= -5);
  if (!a || !b) return a && off(a) < 0.5 ? [a[1], a[2]] : null;
  const f = off(a) / 5;
  return [lon180(a[1] + lon180(b[1] - a[1]) * f), a[2] + (b[2] - a[2]) * f];
}
/** The track as lines, broken where it was never seen. */
function track(rows: Spot[]): LL[][] {
  const runs: LL[][] = [];
  rows.forEach((r, i) => { if (!i || r[0] - rows[i - 1][0] > 5) runs.push([]); runs[runs.length - 1].push([r[1], r[2]]); });
  if (runs.length && rows[0][0] === -180 && rows[rows.length - 1][0] === 175) runs[runs.length - 1].push([rows[0][1], rows[0][2]]);
  return runs.filter((r) => r.length > 1);
}
const auroras = (): Drawing => ({
  ground: mainRings().flatMap((ring) => splitDateLine(ring)).flatMap((path) => {
    const tip = '<b>Main auroras</b><br>Where the brightest band usually is. It never switches off: Jupiter’s own spin powers it more than the sun does.';
    return [{ path, color: GLOW, width: 16, tip }, { path, color: LINE, width: 1.6, tip }];
  }),
});
function spots(_t: number, _sun: LL | null, moons: { name: string; lon: number }[] = []): Drawing {
  const names = Object.keys(SPOTS), halves = ['N', 'S'] as const;
  return {
    ground: names.flatMap((name) => halves.flatMap((h) => track(SPOTS[name][h]).flatMap(splitDateLine).map((path) => ({
      path, color: [...MOON_COLORS[name].slice(0, 3), 130] as RGBA4, width: 1.4, tip: `<b>${name}’s track</b><br>The spot ${name} lights in the auroras moves along this line.`,
    })))),
    dots: names.flatMap((name) => {
      const m = moons.find((x) => x.name === name);
      return m ? halves.flatMap((h) => {
        const at = spotAt(name, h, m.lon);
        return at ? [{ lon: at[0], lat: at[1], color: MOON_COLORS[name], radius: 5, tip: `<b>${name}’s spot</b><br>Where ${name} lights the auroras at the selected time: charged particles run between the moon and the planet along the magnetic field.` }] : [];
      }) : [];
    }),
  };
}

// ---------------------------------------------------------------- cyclones around the poles
type Pass = (typeof CYCLONES)['north'][number];
/** Juno's pass nearest a moment that mapped at least half of a pole's cyclones. */
export function passAt(pole: 'north' | 'south', t: number): Pass {
  const all = CYCLONES[pole].filter((p) => p[1].length >= (pole === 'north' ? 5 : 3));
  return all.reduce((a, b) => (Math.abs(Date.parse(b[0]) - t) < Math.abs(Date.parse(a[0]) - t) ? b : a));
}
const CYCLONE: RGBA4 = [120, 235, 205, 255], SEEN: [number, number] = [Date.parse('2017-02-02'), Date.parse('2022-01-12')];
const cyclones = (t: number): Drawing => ({
  dots: (['north', 'south'] as const).flatMap((pole) => {
    const [date, list] = passAt(pole, t);
    return list.map(([n, lon, lat]) => ({
      lon, lat, color: CYCLONE, radius: 5,
      tip: `<b>${n ? `Cyclone ${n} of ${pole === 'north' ? 8 : 5}` : 'The cyclone over the pole'}</b> <span class="dim">${pole}</span><br>Where Juno’s infrared camera saw it on ${fmtDay(Date.parse(date))}. Each is several thousand km across.`,
    }));
  }),
});
function cycloneNote(t: number) {
  const [n, s] = [passAt('north', t)[0], passAt('south', t)[0]].map((d) => fmtDay(Date.parse(d)));
  const when = t < SEEN[0] ? `Juno first mapped them in 2017: shown as they were then.` : t > SEEN[1] + 60 * DAY ? `This list ends in January 2022, so they are shown where they last were in it (north ${n}, south ${s}). They were still there years later, but will have drifted since.` : `Shown as Juno found them on ${n} (north) and ${s} (south), the nearest passes.`;
  return `Eight storms ring the north pole and five the south, each around one more over the pole itself. They have held that pattern since Juno arrived in 2016, slowly drifting west. ${when} ${t > SEEN[1] + 60 * DAY || t < SEEN[0] ? jump(Date.parse('2021-11-29T12:00Z'), 'See November 2021') + '. ' : ''}Best seen in Globe view from above a pole. Source: ${link(ZENODO(6792465), 'Mura et al. 2022')} (CC BY 4.0).`;
}

// ---------------------------------------------------------------- the magnetic bubble
const ECC = 0.84; // the shock's shape: Saturn's (Went et al. 2011), which also passes through Jupiter's crossings
/** The shock is this much farther out than the edge: Joy et al. 2002 put them at 84 and, between its two usual sizes, about 73 radii. */
const SHOCK = 1.15;
export const edgeAt = (nose: number) => (theta: number) => nose * (2 / (1 + Math.cos(theta))) ** FLARE;
export const shockAt = (nose: number) => (theta: number) => (nose * (1 + ECC)) / (1 + ECC * Math.cos(theta));
export interface Bubble { edge: number; shock: number; /** The crossing its size comes from; null: the usual size. */ on: number | null }
/** The bubble's size at a moment: from a spacecraft that crossed its edge within a day or so, or the usual one. */
export function bubbleSize(t: number): Bubble {
  const d = t / DAY - 0.5, r = EDGE_DAYS.reduce((a, b) => (Math.abs(b[0] - d) < Math.abs(a[0] - d) ? b : a));
  const on = Math.abs(r[0] - d) <= 1.5, edge = on ? r[1] : EDGE_NOSE[1];
  return { edge, shock: edge * SHOCK, on: on ? r[0] * DAY : null };
}
const mkm = (r: number) => `${((r * RJ_KM) / 1e6).toFixed(1)} million km`;
/** The nearest day before a moment with a crossing. */
const lastCrossing = (t: number) => { const l = EDGE_DAYS.filter(([d]) => d * DAY < t - 2 * DAY); return l.length ? l[l.length - 1][0] * DAY + DAY / 2 : null; };
function bubbleNote(t: number) {
  const b = bubbleSize(t), last = b.on == null ? lastCrossing(t) : null;
  return `${b.on == null ? 'Shown at its usual size: no spacecraft is on record crossing its edge at the selected time.' : `<b>Measured:</b> a spacecraft crossed its edge on ${fmtDay(b.on)}, and the size is worked out from there.`} The edge toward the sun is ${b.edge.toFixed(0)} Jupiter radii out (${mkm(b.edge)}); the sun itself would fit inside many times over. Puffs of solar wind squeeze it to about ${EDGE_NOSE[0].toFixed(0)} and let it swell to about ${EDGE_NOSE[2].toFixed(0)}. It is too big to fit on screen whole, even zoomed all the way out; the chart below shows its full shape. The tail is cut short here: it reaches past Saturn’s orbit.${last ? ` ${jump(last, `See ${fmtDay(last)}`)}, a crossing before this.` : ''}`;
}
const W = 288, H = 176, X0 = -70, X1 = 130, S = W / (X1 - X0), xOf = (x: number) => (X1 - x) * S, yOf = (r: number) => H - 16 - r * S * 0.98;
export function bubbleChart(): string {
  const line = (o: LL[]) => o.map(([x, r]) => `${xOf(x).toFixed(1)},${yOf(r).toFixed(1)}`).join(' ');
  const clip = (o: LL[]) => o.filter(([x, r]) => x >= X0 && yOf(r) >= 14);
  const dots = (l: [number, number][], c: string) => `<path d="${l.filter(([x, r]) => x >= X0 + 2 && x <= X1 - 2 && yOf(r) >= 14).map(([x, r]) => `M${xOf(x).toFixed(1)} ${yOf(r).toFixed(1)}h0`).join('')}" stroke="${c}" stroke-width="2" stroke-linecap="round" opacity="0.55"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Where spacecraft crossed the edge of Jupiter’s magnetic bubble and the shock ahead of it, seen from the side, sun to the left">
      ${[100, 50, 0, -50].map((x) => `<line x1="${xOf(x)}" x2="${xOf(x)}" y1="14" y2="${H - 16}" class="g"/><text x="${xOf(x)}" y="${H - 4}" text-anchor="middle">${Math.abs(x)}</text>`).join('')}
      ${dots(SHOCK_DOTS, '#d9874a')}${dots(EDGE_DOTS, '#3987e5')}
      <polyline points="${line(clip(outline(shockAt(EDGE_NOSE[1] * SHOCK), X0)))}" style="stroke:#ffaa5a;stroke-width:1.5;stroke-dasharray:5 3"/>
      <polyline points="${line(clip(outline(edgeAt(EDGE_NOSE[1]), X0)))}" style="stroke:#8cc4ff"/>
      <circle cx="${xOf(0)}" cy="${yOf(0)}" r="2.5" style="fill:#e3cf9f;stroke:none"/><text x="2" y="10">← Sun</text><text x="${W - 2}" y="10" text-anchor="end">Jupiter radii</text>
    </svg>
    <div class="chips"><span><i style="background:#8cc4ff"></i>edge of the bubble</span><span><i style="background:#ffaa5a"></i>bow shock</span></div>
    <p class="hint">Each dot is a place where a spacecraft crossed, from Pioneer 10 in 1973 to Juno; the lines are the usual positions. Most dots are off to the sides because that is where Juno’s orbits reached. Jupiter’s dot is drawn too big. The edge toward the sun was between ${EDGE_NOSE[0].toFixed(0)} and ${EDGE_NOSE[2].toFixed(0)} Jupiter radii out in 8 of every 10 crossings, by our own fit; the shock line is an estimate. Sources: ${link(ZENODO(24207956), 'Jupiter crossing list, 2026')} (CC BY 4.0) and ${link('https://doi.org/10.1029/2001JA009146', 'Joy et al. 2002')}.</p>`;
}

export const JUPITER_EXTRAS: Extra[] = [
  {
    id: 'aurora', label: 'Auroras', on: true, legend: '<span><i style="background:rgb(215,170,255)"></i>where the main auroras usually are</span>', draw: auroras,
    note: () => `Where the main band usually is, not a picture of the selected time. We follow Jupiter’s magnetic field down to the clouds, from lines chosen to match the southern band Hubble measured (within about 1° there; ${link(ZENODO(20852079), 'reference oval')}, CC BY 4.0). The north’s odd shape comes from the lopsided field.`,
  },
  {
    id: 'spots', label: 'Auroral spots of the moons', on: true, draw: spots,
    legend: Object.entries(MOON_COLORS).map(([n, c]) => `<span><i style="background:rgb(${c.slice(0, 3)})"></i>${n}’s spot</span>`).join(''),
    note: () => `Io, Europa and Ganymede each light a spot in both auroras, millions of km away. The lines are the tracks the spots follow, from Juno’s infrared camera; the dots are where they should be now, from where each moon is. Gaps were never seen. Source: ${link(ZENODO(10303022), 'Moirano et al. 2023')} (CC BY 4.0).`,
  },
  { id: 'cyclones', label: 'Polar cyclones', on: true, legend: '<span><i style="background:rgb(120,235,205)"></i>cyclone near a pole</span>', draw: cyclones, note: cycloneNote },
  { id: 'bubble', label: 'Magnetic bubble', on: false, globe: true, side: true, legend: BUBBLE_LEGEND, note: bubbleNote, draw: (t, sun) => { const b = bubbleSize(t); return sun ? bubbleDrawing(edgeAt(b.edge), shockAt(b.shock), sun, -70) : {}; } },
];
export const JUPITER_CHARTS: Giant['charts'] = [{ id: 'bubble', title: 'Size of the magnetic bubble', html: bubbleChart, wire: () => {} }];
