// What only Neptune has data for: which way its magnetic field points, auroras, its magnetic bubble, clouds and sunlight, dark spots, heat.
// Data is baked by scripts/gen-neptune.py. No map drawing here; see planetDeckLayers in main.ts.
import { BUBBLE_LEGEND, bubbleDrawing } from './bubble';
import { footprints, link, makeField, type Drawing, type Extra, type Giant, type LL } from './giants';
import { splitDateLine } from './magnetosphere';
import { CLOUDS, HEAT_YEARS, SUN_UV } from './neptune.gen';
import { FIELD_ROWS } from './outer.gen';
import { edgeAt, shockAt } from './uranus';

type RGBA4 = [number, number, number, number];
const DAY = 86400_000, lon180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

// ---------------------------------------------------------------- where the field points
/** Hours in a day of the magnetic field, from Voyager 2's radio data (Lecacheux et al. 1993), give or take 0.006. */
const DAY_HOURS = 16.108, DAY_ERROR = 0.006;
/** The spin that map longitudes are counted by, degrees a day: Neptune's clouds, 15.97 hours (IAU 2015 "System II", as in JPL Horizons). */
const MAP_SPIN = 541.1397757;
const SLIP = (360 * 24) / DAY_HOURS - MAP_SPIN, SLIP_ERROR = (360 * 24 * DAY_ERROR) / DAY_HOURS ** 2;
/** The two times the field's place on the maps is known: [when, turned east by, give or take degrees]. */
const FLYBY = Date.parse('1989-08-25T04:00Z'), WEBB = Date.parse('2023-06-22T14:02Z');
/**
 * JWST's aurora fits the field model with longitudes counted as Melin et al. 2025 do (IAU 2009, 16.11 hours). At that moment those are
 * 337.6° behind the maps' (both formulas in docs/NOTES.md), and our copy of the model was already turned by 92.3° for the flyby.
 */
const WEBB_SHIFT = -337.6;
const ANCHORS: [number, number, number][] = [[FLYBY, 0, 0], [WEBB, lon180(WEBB_SHIFT + 92.3), 40]];
const anchor = (t: number) => (Math.abs(t - FLYBY) < Math.abs(t - WEBB) ? ANCHORS[0] : ANCHORS[1]);
export const fieldTurn = (t: number) => { const [t0, turn] = anchor(t); return lon180(turn + (SLIP * (t - t0)) / DAY); };
/** How far off that could be, degrees; 180 means the direction is lost. */
export const turnError = (t: number) => { const [t0, , e] = anchor(t); return Math.min(180, e + (SLIP_ERROR * Math.abs(t - t0)) / DAY); };
const place = (t: number) => {
  const e = turnError(t);
  return e < 90 ? `At the selected time their east–west place is right to about ${Math.max(1, Math.ceil(e))}°.`
    : '<b>At the selected time their east–west place is a guess:</b> Neptune’s day is only known to about 20 seconds, which adds up.';
};

// ---------------------------------------------------------------- auroras
/** Outer edge, middle and inner edge. JWST's aurora sits on lines reaching 3 to 20 radii, but below 6 the northern ones don't form a ring. */
const REACH = [6, 10, 20];
let rings: [LL[], LL[]][] | null = null;
export const auroraRings = () => (rings ??= REACH.map((r) => footprints(makeField(FIELD_ROWS.neptune, 1989), r)));
/** The bright patch JWST saw: 200–280° W, 30–60° S in the paper's longitudes, here as east longitudes on our maps that day. */
export const PATCH = { west: -280 + WEBB_SHIFT + 720, east: -200 + WEBB_SHIFT + 720, south: -60, north: -30 };
const patchPath = (move: number): LL[] => {
  const { west, east, south, north } = PATCH, n = 16, p: LL[] = [];
  for (let i = 0; i <= n; i++) p.push([west + ((east - west) * i) / n, south]);
  for (let i = 0; i <= n; i++) p.push([east - ((east - west) * i) / n, north]);
  p.push([west, south]);
  return p.map(([x, y]) => [lon180(x + move), y]);
};
const GLOW: RGBA4 = [150, 90, 255, 60], LINE: RGBA4 = [215, 170, 255, 200], SEEN: RGBA4 = [255, 245, 170, 230];
function auroras(t: number): Drawing {
  const turn = fieldTurn(t), move = (p: LL): LL => [lon180(p[0] + turn), p[1]];
  const tip = '<b>Where auroras form</b><br>Around the magnetic pole here, far from the pole the planet spins on.';
  const ground = auroraRings().flatMap((pair, i) => pair.flatMap((ring) => splitDateLine(ring.map(move)).map((path) => (i === 1 ? { path, color: GLOW, width: 16, tip } : { path, color: LINE, width: 1.6, tip }))));
  if (anchor(t)[0] === WEBB) {
    for (const path of splitDateLine(patchPath(turn - ANCHORS[1][1]))) ground.push({ path, color: SEEN, width: 2,
      tip: '<b>Aurora seen by the James Webb telescope</b> <span class="dim">22 Jun 2023</span><br>Twice as bright as its surroundings in infrared. The box is the area the paper gives, moved along with the planet.' });
  }
  return { ground };
}

// ---------------------------------------------------------------- the magnetic bubble
export const BUBBLE = { edge: 26.5, shock: 34.9 };
const bubbleNote = (t: number) => `${Math.abs(t - FLYBY) < 5 * DAY ? '<b>Measured now:</b> ' : '<b>The size Voyager 2 measured in 1989</b>, the only visit: '}the edge was about 26.5 Neptune radii out toward the sun, and the shock 34.9. It must swell and shrink with the solar wind since, but nothing has been there to see it. Triton orbits well inside, at 14 radii. The shape is an estimate, borrowed from Uranus and Saturn. ${Math.abs(t - FLYBY) < 5 * DAY ? '' : `<button class="link" data-jump="${FLYBY}">See the flyby</button> `}Source: ${link('https://doi.org/10.1126/science.246.4936.1473', 'Ness et al. 1989')}.`;

// ---------------------------------------------------------------- clouds and sunlight by year
const W = 288, LEFT = 34, RIGHT = 8, PH = 74, TOPS = [30, 142], H = 234, Y0 = 1988, Y1 = 2027;
const xOf = (y: number) => LEFT + ((y - Y0) / (Y1 - Y0)) * (W - LEFT - RIGHT);
const PANELS = [
  { name: 'Cloud brightness', unit: '% of the brightest year', rows: CLOUDS, lo: 0, hi: 100, ticks: [0, 50, 100], half: 0 },
  { name: 'Sun’s ultraviolet', unit: 'mW/m² at Earth', rows: SUN_UV, lo: 5, hi: 10, ticks: [6, 8, 10], half: 0.5 },
];
const yOf = (i: number, v: number) => TOPS[i] + (1 - (v - PANELS[i].lo) / (PANELS[i].hi - PANELS[i].lo)) * PH;
const yearTicks = (y: number) => [1990, 2000, 2010, 2020].map((v) => `<text x="${xOf(v)}" y="${y}" text-anchor="middle">${v}</text>`).join('');
export function cloudAt(year: number) {
  const cloud = CLOUDS.find(([y]) => Math.floor(y) === year), sun = SUN_UV.find(([y]) => y === year);
  return `<b>${year}</b>: clouds ${cloud ? `${cloud[1]}%` : 'not measured'} · sun ${sun ? `${sun[1].toFixed(1)} mW/m²` : 'not measured'}`;
}
export function cloudChart(): string {
  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Neptune’s cloud brightness and the sun’s ultraviolet by year: both peak around 2001 and 2014, and clouds nearly vanish after 2019">
      ${PANELS.map((p, i) => `<text x="${LEFT}" y="${TOPS[i] - 9}" class="t">${p.name} <tspan class="u">${p.unit}</tspan></text>
      ${p.ticks.map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${yOf(i, v)}" y2="${yOf(i, v)}" class="g"/><text x="${LEFT - 4}" y="${yOf(i, v) + 3}" text-anchor="end">${v}</text>`).join('')}
      <polyline points="${p.rows.map(([y, v]) => `${xOf(y + p.half).toFixed(1)},${yOf(i, v).toFixed(1)}`).join(' ')}"/>`).join('')}
      ${yearTicks(H - 4)}<line class="c chart-cross" x1="0" x2="0" y1="${TOPS[0]}" y2="${TOPS[1] + PH}" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${cloudAt(2020)}</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>year</th><th>clouds, %</th><th>sun, mW/m²</th></tr>${SUN_UV.map(([y, v]) => `<tr><td>${y}</td><td>${CLOUDS.find(([c]) => Math.floor(c) === y)?.[1] ?? '–'}</td><td>${v.toFixed(1)}</td></tr>`).join('')}</table></details>
    <p class="hint">Move over the chart to read values. Neptune’s bright clouds come and go with the sun’s 11-year cycle, though it is 30 times farther from the sun than we are. The likely link is ultraviolet light making haze that clouds form on. The match is good but not perfect. Clouds: Hubble and the Keck and Lick telescopes, read off a figure in ${link('https://arxiv.org/abs/2307.08157', 'Chavez et al. 2023')}. Sun: ${link('https://lasp.colorado.edu/lisird/data/composite_lyman_alpha', 'LASP LISIRD')}.</p>`;
}
function wireClouds(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), out = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !out || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * W;
    const year = Math.max(1989, Math.min(SUN_UV[SUN_UV.length - 1][0], Math.floor(Y0 + ((x - LEFT) / (W - LEFT - RIGHT)) * (Y1 - Y0)))), at = String(xOf(year + 0.5));
    line.setAttribute('x1', at); line.setAttribute('x2', at); line.setAttribute('visibility', 'visible');
    out.innerHTML = cloudAt(year);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

// ---------------------------------------------------------------- dark spots since 1989
/** [name, first seen, last seen, latitude then, latitude at the end, what is known of its end]. Wong et al. 2018, table 1; the last from Wong et al. 2022 and our maps. */
export const SPOTS: [string, number, number, number, number, string][] = [
  ['Great Dark Spot', 1989, 1990, -20, -17, 'gone by 1994'], ['Dark Spot 2', 1989, 1990, -55, -55, 'gone by 1994'],
  ['North 1994', 1994, 1998, 32, 32, 'gone between 1998 and 2000'], ['North 1996', 1996, 1997, 15, 15, 'gone by 1998'],
  ['South 2015', 2015, 2017.8, -45, -49, 'gone by September 2018'], ['North 2018', 2018, 2022, 23, 7, 'fading in 2022'],
];
const SH = 176, ST = 24, SB = 18, sy = (lat: number) => ST + ((60 - lat) / 120) * (SH - ST - SB);
const side = (lat: number) => `${Math.abs(lat)}°${lat < 0 ? 'S' : 'N'}`;
export function spotChart(): string {
  return `<svg viewBox="0 0 ${W} ${SH}" class="chart-svg" role="img" aria-label="Six dark spots seen on Neptune since 1989, by year and latitude">
      <text x="${LEFT}" y="11" class="t">Dark spots <tspan class="u">latitude</tspan></text>
      ${[60, 30, 0, -30, -60].map((l) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${sy(l)}" y2="${sy(l)}" class="g"/><text x="${LEFT - 4}" y="${sy(l) + 3}" text-anchor="end">${l ? side(l) : '0°'}</text>`).join('')}
      ${SPOTS.map(([name, a, b, l0, l1]) => `<polyline points="${xOf(a).toFixed(1)},${sy(l0).toFixed(1)} ${xOf(b).toFixed(1)},${sy(l1).toFixed(1)}" style="stroke-width:5;stroke-linecap:round"/><text x="${xOf(a) - (a > 2017 ? 6 : 0)}" y="${sy(l0) - 7}" text-anchor="${a > 2014 ? 'middle' : 'start'}">${name}</text>`).join('')}
      ${yearTicks(SH - 4)}
    </svg>
    <details><summary>As a table</summary><table class="probe"><tr><th>spot</th><th>seen</th><th>latitude</th><th>end</th></tr>${SPOTS.map(([n, a, b, l0, l1, end]) => `<tr><td>${n}</td><td>${Math.floor(a)}–${Math.floor(b)}</td><td>${side(l0)}${l1 === l0 ? '' : ` to ${side(l1)}`}</td><td>${end}</td></tr>`).join('')}</table></details>
    <p class="jumps">${[['2015-09-18T12:00Z', '2015'], ['2018-11-05T12:00Z', '2018'], ['2021-09-07T12:00Z', '2021']].map(([d, y]) => `<button class="link" data-jump="${Date.parse(d)}">${y} map</button>`).join(' ')}</p>
    <p class="hint">Storms up to the size of Earth. Unlike Jupiter’s Great Red Spot they last a few years at most, and drift north or south as they go. Start and end years are when someone looked, so real lives may be a little longer. Sources: ${link('https://doi.org/10.3847/1538-3881/aaa6d6', 'Wong et al. 2018')}, ${link('https://ntrs.nasa.gov/citations/20190025773', 'Hsu et al. 2019')}, ${link('https://ui.adsabs.harvard.edu/abs/2022Icar..38715123W/abstract', 'Wong et al. 2022')}.</p>`;
}

// ---------------------------------------------------------------- heat pictures
export const heatPanel = () => `<img src="/neptune/heat.png" alt="Three heat pictures of Neptune, ${HEAT_YEARS.join(', ')}. By 2020 the south pole, at the bottom, outshines everything else." style="width:100%;display:block;border-radius:4px">
    <div style="display:flex;justify-content:space-around">${HEAT_YEARS.map((y) => `<span class="dim">${y}</span>`).join('')}</div>
    <p class="hint">Heat from the stratosphere, above the clouds, in infrared (12 micrometers), north up. Each picture has its own brightness scale, so compare patterns, not years. From 2018 to 2020 the south pole warmed by about 11 °C, fast for a planet whose summer lasts 40 years; nobody is sure why. Taken by the Very Large Telescope (2009, 2018) and Subaru (2020). Source: ${link('https://doi.org/10.3847/PSJ/ac5aa4', 'Roman et al. 2022')}, ${link('https://zenodo.org/records/6391124', 'Zenodo')} (CC BY 4.0).</p>`;

export const NEPTUNE_EXTRAS: Extra[] = [
  {
    id: 'aurora', label: 'Auroras', on: true, draw: auroras,
    legend: '<span><i style="background:rgb(215,170,255)"></i>where auroras form</span><span><i style="background:rgb(255,245,170)"></i>aurora seen by Webb, 2023</span>',
    note: (t) => `Rings around the two magnetic poles, where auroras are expected; not a picture. The box is the one aurora anyone has seen, by the James Webb telescope on 22 June 2023, drawn for times nearer to that than to 1989. ${place(t)} ${Math.abs(t - WEBB) < DAY ? '' : `<button class="link" data-jump="${WEBB}">See that day</button> `}The same observation found the upper atmosphere at 358 K (85 °C). Voyager 2 had measured about 750 K in 1989. Source: ${link('https://doi.org/10.1038/s41550-025-02507-9', 'Melin et al. 2025')}.`,
  },
  {
    id: 'bubble', label: 'Magnetic bubble', on: false, globe: true, side: true, legend: BUBBLE_LEGEND, note: bubbleNote,
    draw: (_, sun) => (sun ? bubbleDrawing(edgeAt(BUBBLE.edge), shockAt(BUBBLE.shock), sun, -30) : {}),
  },
];
export const NEPTUNE_CHARTS: Giant['charts'] = [
  { id: 'clouds', title: 'Clouds and the solar cycle', html: cloudChart, wire: wireClouds },
  { id: 'spots', title: 'Dark spots since 1989', html: spotChart, wire: () => {} },
  { id: 'heat', title: 'Heat pictures', html: heatPanel, wire: () => {} },
];
