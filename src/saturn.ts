// What only Saturn has data for: its magnetic bubble, the gas from Enceladus, auroras and lightning storms, all from Cassini.
// Data is baked by scripts/gen-saturn.py. No map drawing here; see planetDeckLayers in main.ts.
import { add, cross, fromLonLat, outline, toLonLatAlt, unit, type Vec } from './geomagnetic';
import { link, type Drawing, type Extra, type Giant, type LL } from './giants';
import { splitDateLine } from './magnetosphere';
import { EDGE_DAYS, EDGE_DOTS, EDGE_NOSE, FLARE, GAS, SHOCK_DAYS, SHOCK_DOTS, SHOCK_NOSE, STORMS } from './saturn.gen';

type RGBA4 = [number, number, number, number];
const RAD = Math.PI / 180, DAY = 86400_000, RS_KM = 60268, EPOCH = Date.UTC(2004, 0, 1);
const lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
const day = (iso: string) => Date.parse(iso);
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const side = (lat: number) => (lat ? `${Math.abs(lat)}°${lat < 0 ? 'S' : 'N'}` : 'the equator');
const jump = (t: number, text: string) => `<button class="link" data-jump="${t}">${text}</button>`;
const ZENODO = (id: number) => `https://zenodo.org/records/${id}`;

// ---------------------------------------------------------------- the magnetic bubble
const ECC = 0.84; // Went et al. 2011
export const edgeAt = (nose: number) => (theta: number) => nose * (2 / (1 + Math.cos(theta))) ** FLARE;
export const shockAt = (nose: number) => (theta: number) => (nose * (1 + ECC)) / (1 + ECC * Math.cos(theta));
export interface Bubble { edge: number; shock: number; /** Days between the moment asked for and the crossing its size comes from; null: the usual size. */ days: number | null }
/** The bubble's size at a moment: from Cassini's crossings within a day of it, or the usual one. */
export function bubbleSize(t: number): Bubble {
  const d = (t - EPOCH) / DAY - 0.5; // noon of each day
  const near = (rows: [number, number][]) => { const r = rows.reduce((a, b) => (Math.abs(b[0] - d) < Math.abs(a[0] - d) ? b : a)); return Math.abs(r[0] - d) <= 1.5 ? r : null; };
  const e = near(EDGE_DAYS), s = near(SHOCK_DAYS), ratio = SHOCK_NOSE[1] / EDGE_NOSE[1];
  if (!e && !s) return { edge: EDGE_NOSE[1], shock: SHOCK_NOSE[1], days: null };
  // A shock can't be inside the bubble: when the two came from different hours and say so, trust the edge.
  const edge = e ? e[1] : s![1] / ratio;
  return { edge, shock: s && s[1] > edge * 1.05 ? s[1] : edge * ratio, days: Math.abs((e ?? s)![0] - d) };
}
const EDGE: RGBA4 = [90, 180, 255, 190], SHOCK: RGBA4 = [255, 170, 90, 80], TAIL = -20;
function bubble(t: number, sun: LL): Drawing {
  const size = bubbleSize(t), x = fromLonLat(...sun), e1 = unit(cross([0, 0, 1], x)), e2 = cross(x, e1);
  const at = (a: number, rho: number, az: number): Vec => toLonLatAlt(add(add([x[0] * a, x[1] * a, x[2] * a], e1, rho * Math.cos(az)), e2, rho * Math.sin(az)));
  const space: NonNullable<Drawing['space']> = [];
  const shell = (o: LL[], color: RGBA4, ribs: number, width: number) => {
    for (let i = 0; i < ribs; i++) space.push({ path: o.map(([a, r]) => at(a, r, (i / ribs) * 2 * Math.PI)), color, width });
    for (let i = 10; i < o.length; i += 10) space.push({ path: Array.from({ length: 49 }, (_, k) => at(...o[i], (k / 48) * 2 * Math.PI)), color, width: width * 0.8 });
  };
  shell(outline(edgeAt(size.edge), TAIL), EDGE, 12, 1.5);
  shell(outline(shockAt(size.shock), TAIL), SHOCK, 8, 1);
  return { space };
}
const mkm = (r: number) => `${((r * RS_KM) / 1e6).toFixed(1)} million km`;
function bubbleNote(t: number) {
  const b = bubbleSize(t);
  return `${b.days == null
    ? `Shown at its usual size: Cassini wasn’t crossing its edge at the selected time (it did on ${EDGE_DAYS.length} days from 2004 to 2016).`
    : '<b>Measured:</b> Cassini crossed its edge or the shock ahead of it within a day or so of the selected time.'} The edge toward the sun is ${b.edge.toFixed(0)} Saturn radii out (${mkm(b.edge)}), ${b.edge < 21 ? 'squeezed by strong wind' : b.edge > 28 ? 'swollen in thin wind' : 'about usual'}. ${jump(day('2007-05-08T12:00Z'), 'See a day it was measured')}`;
}

const W = 288, H = 176, X0 = -24, X1 = 48, S = W / (X1 - X0), xOf = (x: number) => (X1 - x) * S, yOf = (r: number) => H - 16 - r * S * 0.98;
export function bubbleChart(): string {
  const line = (o: LL[]) => o.map(([x, r]) => `${xOf(x).toFixed(1)},${yOf(r).toFixed(1)}`).join(' ');
  const inside = ([x, r]: [number, number]) => x >= X0 + 1 && x <= X1 - 1 && yOf(r) >= 14;
  const dots = (l: [number, number][], c: string) => `<path d="${l.filter(inside).map((d) => `M${xOf(d[0]).toFixed(1)} ${yOf(d[1]).toFixed(1)}h0`).join('')}" stroke="${c}" stroke-width="2" stroke-linecap="round" opacity="0.55"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Where Cassini crossed the edge of Saturn’s magnetic bubble and the shock ahead of it, seen from the side, sun to the left">
      ${[40, 20, 0, -20].map((x) => `<line x1="${xOf(x)}" x2="${xOf(x)}" y1="14" y2="${H - 16}" class="g"/><text x="${xOf(x)}" y="${H - 4}" text-anchor="middle">${Math.abs(x)}</text>`).join('')}
      ${dots(SHOCK_DOTS, '#d9874a')}${dots(EDGE_DOTS, '#3987e5')}
      <polyline points="${line(outline(shockAt(SHOCK_NOSE[1]), X0))}" style="stroke:#ffaa5a;stroke-width:1.5;stroke-dasharray:5 3"/>
      <polyline points="${line(outline(edgeAt(EDGE_NOSE[1]), X0))}" style="stroke:#8cc4ff"/>
      <circle cx="${xOf(0)}" cy="${yOf(0)}" r="${S}" style="fill:#e3cf9f;stroke:none"/><text x="2" y="10">← Sun</text><text x="${W - 2}" y="10" text-anchor="end">Saturn radii</text>
    </svg>
    <div class="chips"><span><i style="background:#8cc4ff"></i>edge of the bubble</span><span><i style="background:#ffaa5a"></i>bow shock</span></div>
    <p class="hint">Each dot is a place where Cassini crossed, 2004–2016; the lines are the usual positions. The edge toward the sun was between ${EDGE_NOSE[0].toFixed(0)} and ${EDGE_NOSE[2].toFixed(0)} Saturn radii out in 8 of every 10 crossings, pushed in and out by the solar wind. Earth’s is usually about 10 Earth radii, and Saturn is 9 times wider. The gaps are where Cassini didn’t fly. Source: ${link(ZENODO(5913537), 'Jackman, list of crossings')} (CC BY 4.0). The bubble’s curve is our fit to them; it is taken as round, though the real one is flattened at the poles. The shock’s curve is from ${link('https://doi.org/10.1029/2010JA016349', 'Went et al. 2011')}.</p>`;
}

// ---------------------------------------------------------------- charged gas from Enceladus
const L0 = 2.4, LSTEP = 0.2, LATSTEP = 3, LAT0 = -60, L1 = L0 + (GAS[0].length - 1) * LSTEP;
/** Electrons per cubic cm at a distance from the center (Saturn radii) and latitude; null outside the map. */
export function gasAt(r: number, lat: number): number | null {
  const L = r / Math.cos(lat * RAD) ** 2, i = (L - L0) / LSTEP, k = (lat - LAT0) / LATSTEP; // the field line through this place
  if (i < -1e-6 || L > L1 + 1e-6 || k < 0 || k > GAS.length - 1) return null;
  const i0 = Math.max(0, Math.min(GAS[0].length - 2, Math.floor(i))), k0 = Math.min(GAS.length - 2, Math.floor(k)), u = i - i0, v = k - k0;
  return 10 ** ((GAS[k0][i0] * (1 - u) * (1 - v) + GAS[k0][i0 + 1] * u * (1 - v) + GAS[k0 + 1][i0] * (1 - u) * v + GAS[k0 + 1][i0 + 1] * u * v) / 100);
}
/** Clear below 1 per cubic cm, brightest at 100. */
export const gasColor = (d: number | null): RGBA4 => {
  const f = d == null ? 0 : Math.max(0, Math.min(1, Math.log10(d) / 2));
  return [Math.round(40 + 130 * f), Math.round(170 + 75 * f), Math.round(190 + 40 * f), Math.round(150 * f)];
};
const GAS_OUT = 12, GAS_LAT = 45;
const MOON_AT: [string, number][] = [['Enceladus', 3.95], ['Tethys', 4.89], ['Dione', 6.26], ['Rhea', 8.75]];
const GW = 288, GH = 150, GL = 30, GT = 26, GB = 18, gx = (r: number) => GL + ((r - 2) / 12) * (GW - GL - 8), gy = (d: number) => GT + (1 - (Math.log10(d) + 1) / 3) * (GH - GT - GB);
const GAS_R = Array.from({ length: 57 }, (_, i) => +(L0 + i * 0.2).toFixed(1)).filter((r) => r <= 13.6);
const gasRead = (r: number) => { const d = gasAt(r, 0)!; return `<b>${r.toFixed(1)} Saturn radii out</b> (${Math.round((r * RS_KM) / 1000).toLocaleString('en-US')},000 km)<br>${d.toFixed(d < 10 ? 1 : 0)} electrons per cubic cm`; };
export function gasChart(): string {
  return `<svg viewBox="0 0 ${GW} ${GH}" class="chart-svg" role="img" aria-label="Electrons per cubic centimeter around Saturn’s equator against distance, with the orbits of four moons">
      ${[0.1, 1, 10, 100].map((d) => `<line x1="${GL}" x2="${GW - 8}" y1="${gy(d)}" y2="${gy(d)}" class="g"/><text x="${GL - 4}" y="${gy(d) + 3}" text-anchor="end">${d}</text>`).join('')}
      ${[4, 6, 8, 10, 12, 14].map((r) => `<text x="${gx(r)}" y="${GH - 5}" text-anchor="middle">${r}</text>`).join('')}
      ${MOON_AT.map(([n, r], i) => `<line x1="${gx(r)}" x2="${gx(r)}" y1="${i % 2 ? 22 : 12}" y2="${GH - GB}" class="g"/><text x="${gx(r) + 2}" y="${i % 2 ? 20 : 10}">${n}</text>`).join('')}
      <polyline points="${GAS_R.map((r) => `${gx(r).toFixed(1)},${gy(gasAt(r, 0)!).toFixed(1)}`).join(' ')}"/>
      <line class="c chart-cross" x1="0" x2="0" y1="${GT}" y2="${GH - GB}" visibility="hidden"/><circle r="4" cx="0" cy="0" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${gasRead(4)}: about where Enceladus orbits</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>Saturn radii</th><th>electrons per cm³</th></tr>${[3, 4, 5, 6, 8, 10, 12].map((r) => `<tr><td>${r}</td><td>${gasAt(r, 0)!.toFixed(1)}</td></tr>`).join('')}</table></details>
    <p class="hint">Across: distance from Saturn’s center, in its radii, along the equator. Up: electrons per cubic cm, each step ten times more. Move over the chart to read values. An average over Cassini’s 13 years, smoothed by a model. Source: ${link(ZENODO(22658281), 'global map of electron densities, Zenodo')} (CC BY 4.0).</p>`;
}
function wireGasChart(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), read = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross'), dot = root.querySelector<SVGCircleElement>('circle');
  if (!svg || !read || !line || !dot) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), want = 2 + ((((e.clientX - box.left) / box.width) * GW - GL) / (GW - GL - 8)) * 12;
    const r = GAS_R.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)), x = String(gx(r));
    line.setAttribute('x1', x); line.setAttribute('x2', x); line.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x); dot.setAttribute('cy', String(gy(gasAt(r, 0)!))); dot.setAttribute('visibility', 'visible');
    read.innerHTML = gasRead(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

// ---------------------------------------------------------------- auroras
/** Circles fitted to the usual auroras: [pole, radius in degrees, how far the center is off the pole]. Carbary 2012; the offsets are the middles of the ranges given. */
const OVALS: [1 | -1, number, number][] = [[1, 15.2, 1.5], [-1, 16.1, 2.5]];
/** Off the pole toward 3 in the morning, local time: 135° west of the noon side. */
const TOWARD = -135;
/** The oval as [lon, lat] points; `sunLon` is where it's noon. */
export function auroraOval([pole, radius, off]: [1 | -1, number, number], sunLon: number): LL[] {
  const c = fromLonLat(lon180(sunLon + TOWARD), pole * (90 - off)), e1 = unit(cross([0, 0, 1], c)), e2 = cross(c, e1);
  return Array.from({ length: 121 }, (_, i): LL => {
    const a = (i / 120) * 2 * Math.PI, k = Math.sin(radius * RAD), p = add(add([c[0] * Math.cos(radius * RAD), c[1] * Math.cos(radius * RAD), c[2] * Math.cos(radius * RAD)], e1, k * Math.cos(a)), e2, k * Math.sin(a));
    return [Math.atan2(p[1], p[0]) / RAD, Math.asin(Math.max(-1, Math.min(1, p[2]))) / RAD];
  });
}
const auroras = (sun: LL): Drawing => ({
  ground: OVALS.flatMap((o) => splitDateLine(auroraOval(o, sun[0])).flatMap((path) => {
    const tip = `<b>${o[0] > 0 ? 'Northern' : 'Southern'} aurora</b> <span class="dim">where it usually is</span><br>A ring about ${o[1].toFixed(0)}° from the pole, 4° wide on the morning side and 8° in the evening. Brightest near 5 in the morning, local time.`;
    return [{ path, color: [150, 90, 255, 70] as RGBA4, width: 13, tip }, { path, color: [215, 170, 255, 235] as RGBA4, width: 2.5, tip }];
  })),
});

// ---------------------------------------------------------------- lightning storms
export interface Storm { name: string; lat: number; spells: [string, string][] }
export const LIGHTNING: Storm[] = STORMS.map(([name, lat, spells]) => ({ name, lat, spells }));
/** The storms flashing on a day. */
export const stormsAt = (t: number) => LIGHTNING.filter((s) => s.spells.some(([a, b]) => t >= day(a) && t < day(b) + DAY));
const NOTE: Record<string, string> = {
  D: 'The only one found at the equator. No cloud was seen for it.', 0: 'No cloud was seen for it.',
  J: 'The Great White Spot: a giant storm that wrapped all the way around the planet. They come about once every 30 years.', K: 'It came and went for three years.',
};
const FLASH: RGBA4 = [255, 226, 110, 235];
const storms = (t: number): Drawing => {
  const on = stormsAt(t);
  return {
    ground: on.flatMap((s) => {
      const path: LL[] = Array.from({ length: 73 }, (_, i): LL => [i * 5 - 180, s.lat]);
      const tip = `<b>Lightning storm ${s.name}</b> <span class="dim">${side(s.lat)}</span><br>Flashing at this time, somewhere along this line. ${NOTE[s.name] ?? ''}`;
      return [{ path, color: [255, 200, 60, 60] as RGBA4, width: 14, tip }, { path, color: FLASH, width: 2, tip }];
    }),
    labels: on.flatMap((s) => [-135, -45, 45, 135].map((lon) => ({ lon, lat: s.lat, text: `Lightning: storm ${s.name}`, color: FLASH }))),
  };
};
const range = (s: Storm) => `${fmtDay(s.spells[0][0])} – ${fmtDay(s.spells[s.spells.length - 1][1])}`;
/** A moment well inside a storm's longest spell. */
export const stormMoment = (s: Storm) => { const [a, b] = s.spells.reduce((x, y) => (day(y[1]) - day(y[0]) > day(x[1]) - day(x[0]) ? y : x)); return Math.floor((day(a) + day(b)) / 2 / DAY) * DAY + DAY / 2; };
function stormNote(t: number) {
  const on = stormsAt(t);
  if (on.length) return `${on.map((s) => `<b>Storm ${s.name}</b> was flashing at ${side(s.lat)}, ${range(s)}. ${NOTE[s.name] ?? ''}`).join(' ')} The line marks its latitude; where along it the storm was isn’t in this data.`;
  const listening = t >= day('2004-05-26') && t < day('2017-09-15');
  return `${listening ? 'No storm was flashing at the selected time.' : 'Not known for the selected time: only Cassini listened for them, from 2004 to 2017.'} ${jump(stormMoment(LIGHTNING.find((s) => s.name === 'J')!), 'See the giant storm of 2011')}, or pick one under “Lightning storms” below.`;
}
const YL = 30, YT = 8, YH = 84, Y0 = Date.UTC(2004, 0, 1), Y1 = Date.UTC(2014, 0, 1), tx = (t: number) => YL + ((t - Y0) / (Y1 - Y0)) * (W - YL - 4), ty = (lat: number) => YT + ((60 - lat) / 105) * YH;
export function stormChart(): string {
  return `<svg viewBox="0 0 ${W} ${YT + YH + 16}" class="chart-svg" role="img" aria-label="Saturn’s twelve lightning storms by date and latitude, 2004 to 2013">
      ${[50, 35, 0, -35].map((l) => `<line x1="${YL}" x2="${W - 4}" y1="${ty(l)}" y2="${ty(l)}" class="g"/><text x="${YL - 4}" y="${ty(l) + 3}" text-anchor="end">${l ? side(l) : '0°'}</text>`).join('')}
      ${[2004, 2006, 2008, 2010, 2012].map((y) => `<text x="${tx(Date.UTC(y, 0, 1))}" y="${YT + YH + 12}">${y}</text>`).join('')}
      ${LIGHTNING.flatMap((s) => s.spells.map(([a, b]) => `<rect x="${tx(day(a)).toFixed(1)}" y="${ty(s.lat) - 4}" width="${Math.max(2, tx(day(b) + DAY) - tx(day(a))).toFixed(1)}" height="8" rx="1.5" fill="#ffd75e"><title>Storm ${s.name}: ${fmtDay(a)} – ${fmtDay(b)}</title></rect>`)).join('')}
    </svg>
    <div class="jumps">${LIGHTNING.map((s) => jump(stormMoment(s), `${s.name} · ${side(s.lat)} · ${range(s)}`)).join('')}</div>
    <p class="hint">Click a storm to go to it. Cassini picked up their lightning as radio crackle, thousands of times stronger than Earth’s. It heard none from the end of 2013 until it fell into Saturn in 2017. Dates are the first and last flashes recorded; storm K’s bars are its busier spells. Source: ${link(ZENODO(15130338), 'Fischer, Saturn lightning data')} (CC BY 4.0); latitudes from ${link('https://doi.org/10.1029/2025JE009079', 'Imai et al. 2026')}.</p>`;
}

export const SATURN_EXTRAS: Extra[] = [
  {
    id: 'aurora', label: 'Auroras', on: true, legend: '<span><i style="background:rgb(215,170,255)"></i>where auroras usually are</span>', draw: (_t, sun) => (sun ? auroras(sun) : {}),
    note: () => `Where they usually are, not a picture of the selected time. Each ring’s center sits 1 to 3° off the pole, toward the early morning side, so it turns with the sun, not the clouds. The light is mostly ultraviolet. Averaged from Cassini images, 2007–2009: ${link('https://doi.org/10.1029/2012JA017670', 'Carbary 2012')}.`,
  },
  { id: 'storms', label: 'Lightning storms', on: true, legend: '<span><i style="background:rgb(255,226,110)"></i>latitude of a lightning storm</span>', draw: storms, note: stormNote },
  {
    id: 'bubble', label: 'Magnetic bubble', on: false, globe: true, side: true, draw: (t, sun) => (sun ? bubble(t, sun) : {}), note: bubbleNote,
    legend: '<span><i style="background:rgb(90,180,255)"></i>edge of the magnetic bubble</span><span><i style="background:rgb(255,170,90)"></i>bow shock</span>',
  },
  {
    id: 'gas', label: 'Charged gas from Enceladus', on: false, globe: true, legend: '<span><i style="background:rgb(150,235,225)"></i>charged gas, 1 to 100 electrons per cubic cm</span>',
    draw: () => ({ fog: { inner: L0, outer: GAS_OUT, lat: GAS_LAT, rgba: (r, lat) => gasColor(gasAt(r, lat)) } }),
    note: () => `Enceladus sprays water into space. Sunlight and collisions charge it, and Saturn’s magnetic field sweeps it into this doughnut around the planet. Drawn as a sheet along the equator and two standing slices; the real cloud fills the space between them. The average of 2004 to 2017.`,
  },
];
export const SATURN_CHARTS: Giant['charts'] = [
  { id: 'storms', title: 'Lightning storms', html: stormChart, wire: () => {} },
  { id: 'bubble', title: 'Size of the magnetic bubble', html: bubbleChart, wire: () => {} },
  { id: 'gas', title: 'Gas by distance', html: gasChart, wire: wireGasChart },
];
