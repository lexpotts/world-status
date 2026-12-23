// What only Uranus has data for: where its magnetic field points on any date, auroras, its magnetic bubble and how it cooled.
// Data is baked by scripts/gen-uranus.py. No map drawing here; see planetDeckLayers in main.ts.
import { BUBBLE_LEGEND, bubbleDrawing } from './bubble';
import { add, cross, dipoleAxis, toLonLatAlt, traceLine, unit, type Vec } from './geomagnetic';
import { link, makeField, type Drawing, type Extra, type Giant, type LL } from './giants';
import { splitDateLine } from './magnetosphere';
import { FIELD_ROWS } from './outer.gen';
import { COOLING, EDGE_YEARS } from './uranus.gen';

type RGBA4 = [number, number, number, number];
const DAY = 86400_000, FLYBY = Date.parse('1986-01-24T18:00Z');
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

// ---------------------------------------------------------------- where the field points
/** Hours in a day on Uranus: Hubble followed the auroras from 2011 to 2022 (Lamy et al. 2025), give or take 0.00001. */
export const DAY_HOURS = 17.247864;
/** The spin that map longitudes are counted by (IAU, and so JPL and Hubble's maps), degrees a day. It is 28 seconds a turn too fast. */
const MAP_SPIN = -501.1600928;
/** How far east of its place in 1986 the magnetic field sits on the maps: 0.23° more each day, 83° a year. */
export const fieldTurn = (t: number) => lon180((((-360 * 24) / DAY_HOURS - MAP_SPIN) * (t - FLYBY)) / DAY);
/** How far off that could be, degrees. */
export const turnError = (t: number) => Math.abs(((360 * 24) / DAY_HOURS) * (0.00001 / DAY_HOURS) * ((t - FLYBY) / DAY));

// ---------------------------------------------------------------- auroras
const FIELD = makeField(FIELD_ROWS.uranus, 1986);
/** Where field lines that cross the magnetic equator at `reach` radii come down, around both poles, as the maps were in 1986. */
export function footprints(reach: number, steps = 72): [LL[], LL[]] {
  const a = dipoleAxis(FIELD), e1 = unit(cross([0, 0, 1], a)), e2 = cross(a, e1);
  const ring = (dir: number) => Array.from({ length: steps + 1 }, (_, i): LL => {
    const b = ((i % steps) / steps) * 2 * Math.PI, seed: Vec = add([e1[0] * reach * Math.cos(b), e1[1] * reach * Math.cos(b), e1[2] * reach * Math.cos(b)], e2, reach * Math.sin(b));
    const p = traceLine(FIELD, seed, 60, dir), end = toLonLatAlt(p[p.length - 1]);
    return [end[0], end[1]];
  });
  return [ring(1), ring(-1)];
}
/** The band auroras are expected in, outer edge first: lines reaching 5 to 20 radii (Lamy et al. 2017). */
const REACH = [5, 8, 20];
let rings: [LL[], LL[]][] | null = null;
/**
 * Auroras Hubble saw: [when, how far east of the middle of Uranus's face, latitude, longitude uncertainty, brightness in kR, longitude
 * the maps give that middle (JPL Horizons)]. Lamy et al. 2017, table 1; its latitudes count the other way up, and its
 * "2014-11-14" is 24 November, as the text says and the turning of the planet confirms. A faint ring in 1998 is left out: too vague.
 */
const SEEN: [string, number, number, number, number, number][] = [
  ['2011-11-16T15:32Z', 49 - 338, -11, 5, 11, 201.35], ['2011-11-29T02:09Z', 55 - 93, -9, 3, 10, 316.49],
  ['2012-09-27T15:00Z', 297 - 296, 50, 11, 5, 158.85], ['2012-09-27T15:27Z', 294 - 304, 49, 11, 15, 168.17],
  ['2014-11-01T23:57Z', 105 - 111, 40, 7, 6, 334.24], ['2014-11-02T00:26Z', 105 - 120, 38, 13, 15, 344.2],
  ['2014-11-24T08:34Z', 105 - 155, 44, 15, 17, 18.86], ['2014-11-24T09:04Z', 115 - 165, 42, 10, 24, 29.17],
];
/** The same, with longitudes wound back to 1986 so they can be compared with each other and with the field. */
export const SIGHTINGS = SEEN.map(([iso, east, lat, err, kr, middle]) => ({ t: Date.parse(iso), lat, err, kr, lon: lon180(middle + east - fieldTurn(Date.parse(iso))) }));
const GLOW: RGBA4 = [150, 90, 255, 60], LINE: RGBA4 = [215, 170, 255, 200], SPOT: RGBA4 = [255, 245, 170, 255];
function auroras(t: number): Drawing {
  rings ??= REACH.map((r) => footprints(r));
  const turn = fieldTurn(t), move = (p: LL): LL => [lon180(p[0] + turn), p[1]];
  const tip = '<b>Where auroras form</b><br>Around the magnetic pole here, which is far from the pole the planet spins on. They come as patches that light up for minutes, not a full ring.';
  return {
    ground: rings.flatMap((pair, i) => pair.flatMap((ring) => splitDateLine(ring.map(move)).map((path) => (i === 1 ? { path, color: GLOW, width: 16, tip } : { path, color: LINE, width: 1.6, tip })))),
    dots: SIGHTINGS.map((s) => ({
      lon: lon180(s.lon + turn), lat: s.lat, color: SPOT, radius: 4,
      tip: `<b>Aurora seen by Hubble</b> <span class="dim">${new Date(s.t).toISOString().slice(0, 16).replace('T', ' ')} UTC</span><br>${s.kr} kilorayleighs in ultraviolet, placed to about ${s.err}°. Shown where that spot has turned to at the selected time.`,
    })),
  };
}
const about = (t: number) => { const e = turnError(t); return e < 0.5 ? 'under 1°' : `about ${Math.ceil(e)}°`; };

// ---------------------------------------------------------------- the magnetic bubble
const FLARE = 0.6, USUAL = 22.2; // Jasinski et al. 2024
/** Voyager 2 at the flyby: edge and shock toward the sun. */
const MET = { edge: 17.3, shock: 23.5 }, LEFT = Date.parse('1986-01-30T00:00Z');
export function bubbleSize(t: number): { edge: number; shock: number; from: 'voyager' | 'wind' | 'usual' } {
  if (t >= Date.parse('1986-01-24T00:00Z') && t < LEFT) return { ...MET, from: 'voyager' };
  const row = EDGE_YEARS.find(([y]) => y === new Date(t).getUTCFullYear()), edge = row ? row[1] : USUAL;
  return { edge, shock: (edge * MET.shock) / MET.edge, from: row ? 'wind' : 'usual' };
}
export const edgeAt = (nose: number) => (theta: number) => nose * (2 / (1 + Math.cos(theta))) ** FLARE;
/** The shock's curve was only ever crossed on one path here: this is Saturn's (Went et al. 2011). */
export const shockAt = (nose: number) => (theta: number) => (nose * 1.84) / (1 + 0.84 * Math.cos(theta));
function bubbleNote(t: number) {
  const b = bubbleSize(t), how = {
    voyager: '<b>Measured:</b> from where Voyager 2 crossed it, the edge was about 17 Uranus radii out toward the sun, and the shock 23.5. The wind had just squeezed it: it is this small less than 5% of the time.',
    wind: `Its average size that year: the edge ${b.edge.toFixed(0)} Uranus radii out toward the sun, worked out from the solar wind near Earth.`,
    usual: `Its usual size: the edge ${b.edge.toFixed(0)} Uranus radii out toward the sun. Estimates by year run from ${EDGE_YEARS[0][0]} to ${EDGE_YEARS[EDGE_YEARS.length - 1][0]}.`,
  }[b.from];
  return `${how} That is about where the moon Oberon orbits, so now and then Oberon slips outside. Only Voyager 2 has ever been there, so the shape is an estimate: a smooth curve, with the shock’s borrowed from Saturn. ${b.from === 'voyager' ? '' : `<button class="link" data-jump="${FLYBY}">See the flyby</button> `}Sources: ${link('https://doi.org/10.1038/s41550-024-02389-3', 'Jasinski et al. 2024')}, ${link('https://zenodo.org/records/13838225', 'yearly sizes, Zenodo')} (CC BY 4.0).`;
}

// ---------------------------------------------------------------- the cooling
const W = 288, H = 160, LEFT_X = 34, TOP = 22, BOTTOM = 18, Y0 = 1984, Y1 = 2020, K0 = 400, K1 = 800;
const xOf = (y: number) => LEFT_X + ((y - Y0) / (Y1 - Y0)) * (W - LEFT_X - 8), yOf = (k: number) => TOP + (1 - (k - K0) / (K1 - K0)) * (H - TOP - BOTTOM);
const read = ([y, k]: [number, number]) => `<b>${Math.floor(y)}</b>: ${k} K (${k - 273} °C)${y === COOLING[0][0] ? ', from Voyager 2' : ''}`;
export function coolingChart(): string {
  const last = COOLING[COOLING.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Average temperature of Uranus’s upper atmosphere, falling from 750 K in 1986 to 486 K in 2018">
      <text x="${LEFT_X}" y="11" class="t">Upper atmosphere <tspan class="u">K</tspan></text>
      ${[400, 500, 600, 700, 800].map((k) => `<line x1="${LEFT_X}" x2="${W - 8}" y1="${yOf(k)}" y2="${yOf(k)}" class="g"/><text x="${LEFT_X - 4}" y="${yOf(k) + 3}" text-anchor="end">${k}</text>`).join('')}
      ${[1990, 2000, 2010, 2020].map((y) => `<text x="${xOf(y)}" y="${H - 4}" text-anchor="${y === 2020 ? 'end' : 'middle'}">${y}</text>`).join('')}
      <polyline class="other" points="${COOLING.map(([y, k]) => `${xOf(y).toFixed(1)},${yOf(k).toFixed(1)}`).join(' ')}"/>
      ${COOLING.map(([y, k]) => `<circle r="3.5" cx="${xOf(y).toFixed(1)}" cy="${yOf(k).toFixed(1)}" style="stroke-width:1"/>`).join('')}
      <text x="${xOf(COOLING[0][0]) + 7}" y="${yOf(COOLING[0][1]) + 3}">Voyager 2</text><line class="c chart-cross" x1="0" x2="0" y1="${TOP}" y2="${H - BOTTOM}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${read(last)}</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>year</th><th>K</th><th>°C</th></tr>${COOLING.map(([y, k]) => `<tr><td>${Math.floor(y)}</td><td>${k}</td><td>${k - 273}</td></tr>`).join('')}</table></details>
    <p class="hint">Thousands of km above the clouds, averaged over the whole planet. Move over the chart to read values. It has kept cooling for over 30 years, straight through the 2007 equinox, so the seasons don’t explain it. The likely cause is the solar wind, which has weakened over the same years. Voyager 2 measured it in 1986; the rest are from telescopes on Earth. Source: ${link('https://zenodo.org/records/13838225', 'data for “Solar wind power likely governs Uranus’ thermosphere temperature”')} (CC BY 4.0).</p>`;
}
function wireCooling(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !out || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * W;
    const r = COOLING.reduce((a, b) => (Math.abs(xOf(b[0]) - x) < Math.abs(xOf(a[0]) - x) ? b : a));
    line.setAttribute('x1', String(xOf(r[0]))); line.setAttribute('x2', String(xOf(r[0]))); line.setAttribute('visibility', 'visible');
    out.innerHTML = read(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

export const URANUS_EXTRAS: Extra[] = [
  {
    id: 'aurora', label: 'Auroras', on: true, draw: auroras,
    legend: '<span><i style="background:rgb(215,170,255)"></i>where auroras form</span><span><i style="background:rgb(255,245,170)"></i>aurora seen by Hubble</span>',
    note: (t) => `Rings around the two magnetic poles, where auroras are expected, turned to where they are at the selected time (right to ${about(t)}). Not a picture: real ones are brief patches. Dots are the eight times Hubble caught one, 2011–2014, moved along with the planet. Sources: ${link('https://arxiv.org/abs/1702.08705', 'Lamy et al. 2017')}; spin from ${link('https://doi.org/10.1038/s41550-025-02492-z', 'Lamy et al. 2025')}.`,
  },
  {
    id: 'bubble', label: 'Magnetic bubble', on: false, globe: true, side: true, legend: BUBBLE_LEGEND, note: bubbleNote,
    draw: (t, sun) => { const b = bubbleSize(t); return sun ? bubbleDrawing(edgeAt(b.edge), shockAt(b.shock), sun, -20) : {}; },
  },
];
export const URANUS_CHARTS: Giant['charts'] = [{ id: 'cooling', title: 'Cooling since 1986', html: coolingChart, wire: wireCooling }];
