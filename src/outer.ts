// Saturn, Uranus and Neptune: dated Hubble cloud maps, magnetic fields (Cassini, Voyager 2), winds,
// upper atmospheres (Cassini, JWST) and rings. Data is baked by scripts/gen-outer.py; shared machinery is in giants.ts.
import { shadowExtra } from './shadows';
import { depthChart, wireDepthChart } from './depths';
import { link, magnet, makeField, OPAL_LINK, type Giant, type Measure, type RGB } from './giants';
import { SATURN_CHARTS, SATURN_EXTRAS } from './saturn';
import { fieldTurn as neptuneTurn, NEPTUNE_CHARTS, NEPTUNE_EXTRAS } from './neptune';
import { fieldTurn, URANUS_CHARTS, URANUS_EXTRAS } from './uranus';
import { FIELD_ROWS, GLOW, OUTER_MAPS, SATURN_RINGS, SATURN_UPPER, URANUS_PROFILE, WINDS } from './outer.gen';

export { OUTER_MAPS };
type Outer = keyof typeof OUTER_MAPS;
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- magnetic fields
const WARM: RGB[] = [[255, 120, 90], [255, 190, 90], [190, 230, 110], [90, 220, 190], [90, 170, 255]];
const shells = (reach: number[]) => reach.map((r, i): [number, RGB] => [r, WARM[i]]);
const SATURN_MAGNET = magnet(makeField(FIELD_ROWS.saturn, 2017), 54364 / 60268, shells([1.6, 2.4, 3.95, 6.3, 8.7]));
const URANUS_MAGNET = magnet(makeField(FIELD_ROWS.uranus, 1986), 24973 / 25559, shells([1.6, 2.2, 3.2, 4.2, 5.1]));
const NEPTUNE_MAGNET = magnet(makeField(FIELD_ROWS.neptune, 1989), 24341 / 24764, shells([1.6, 2.2, 3.2, 4.2, 5.1]));
const FIELD_RAMP: RGB[] = [[18, 16, 60], [48, 52, 150], [70, 120, 215], [130, 190, 240], [235, 248, 255]];
const fieldMeasure = (m: typeof SATURN_MAGNET, top: number, when: string, note: string): Measure => ({
  id: 'field', label: 'Magnetic field strength', short: 'Magnetic field', unit: 'gauss', when, domain: [0, top], digits: 2,
  ramp: FIELD_RAMP, value: m.strength, grid: [180, 90], smooth: true, note: `Strength at the 1-bar level (about the cloud tops). Earth’s surface field is 0.25 to 0.65 gauss. ${note}`,
});

// ---------------------------------------------------------------- winds
/** Speed along the planet's spin at a latitude, m/s; null where none was measured. */
export function windIn(rows: [number, number][], lat: number): number | null {
  const i = rows.findIndex(([l]) => l >= lat);
  if (i < 0 || (i === 0 && rows[0][0] - lat > 0.5)) return null;
  if (i === 0) return rows[0][1];
  const [a, u] = rows[i - 1], [b, v] = rows[i];
  return b - a > 3 ? null : u + ((v - u) * (lat - a)) / (b - a);
}
export const windAt = (p: Outer, lat: number) => windIn(WINDS[p], lat);
export const windMeasure = (rows: [number, number][], top: number, when: string, note: string): Measure => ({
  id: 'wind', label: 'Winds', short: 'Wind', unit: 'm/s', when, domain: [-top, top], digits: 0,
  // Against the spin, still, with the spin.
  ramp: [[42, 120, 214], [130, 170, 215], [120, 120, 118], [235, 160, 120], [235, 104, 52]],
  value: (_lon, lat) => windIn(rows, lat), grid: [1, 360], smooth: false,
  note: `Speed around the planet, by latitude. Orange blows the way the planet turns, blue against it; gray is close to still. On Earth, 70 m/s is a category 5 hurricane. ${note}`,
});

// ---------------------------------------------------------------- temperature by latitude (Voyager infrared)
/** Temperature at a latitude, K, blended between the middles of the bands measured; null outside them and in gaps. */
export function glowIn(rows: [number, number, number][], width: number, lat: number): number | null {
  const near = rows.find(([l]) => Math.abs(l - lat) <= width / 2);
  if (!near) return null;
  const next = rows.find(([l]) => Math.abs(l - near[0] - Math.sign(lat - near[0]) * width) < 0.1 && l !== near[0]);
  return next ? near[1] + ((next[1] - near[1]) * Math.abs(lat - near[0])) / width : near[1];
}
export const glowAt = (p: Outer, lat: number) => glowIn(GLOW[p], p === 'saturn' ? 5 : 10, lat);
export const glowMeasure = (at: (lat: number) => number | null, domain: [number, number], when: string, note: string, depth = 'near 0.1 to 0.2 bar: above most of the clouds, around the coldest layer'): Measure => ({
  id: 'glow', label: 'Temperature by latitude', short: 'Temperature', unit: 'K', when, domain, digits: 1,
  ramp: [[45, 14, 20], [120, 35, 30], [205, 85, 35], [250, 165, 75], [255, 240, 205]],
  value: (_lon, lat) => at(lat), grid: [1, 360], smooth: false,
  note: `Heat the planet itself gives off, ${depth}. It is an average around the planet, so it only varies with latitude. ${note} The color scale is stretched, and differs between planets. We averaged the raw readings ourselves: ${link('https://pds-rings.seti.org/holdings/volumes/VG_20xx/VG_2001/', 'Voyager infrared spectrometer, NASA PDS')} (25 to 33 micrometers).`,
});

// ---------------------------------------------------------------- Saturn's upper atmosphere
const SPOT = 5;
/** Temperature of the nearest place measured, K, within 5° of it. */
export function saturnUpper(lon: number, lat: number): number | null {
  let best = SPOT, k: number | null = null;
  for (const [la, lo, t] of SATURN_UPPER) {
    if (Math.abs(la - lat) > SPOT) continue;
    const c = Math.sin(la * RAD) * Math.sin(lat * RAD) + Math.cos(la * RAD) * Math.cos(lat * RAD) * Math.cos((lon - lo) * RAD);
    const d = Math.acos(Math.min(1, c)) / RAD;
    if (d < best) { best = d; k = t; }
  }
  return k;
}

// ---------------------------------------------------------------- rings
const SATURN_KM = 60268, RING_0 = 72000, RING_STEP = 50;
const blocked = Uint8Array.from(atob(SATURN_RINGS), (c) => c.charCodeAt(0));
/** Share of starlight Saturn's rings block at a distance from the center, km (0 to 1). */
export function ringBlocks(km: number): number {
  const i = Math.round((km - RING_0) / RING_STEP);
  return i >= 0 && i < blocked.length ? blocked[i] / 255 : 0;
}
/** Narrow rings: [name, distance from the center km, how visible to draw them]. */
type Narrow = [string, number, number];
export const URANUS_RINGS: Narrow[] = [['6', 41837, 0.4], ['5', 42234, 0.4], ['4', 42571, 0.4], ['Alpha', 44718, 0.6], ['Beta', 45661, 0.6], ['Eta', 47176, 0.45], ['Gamma', 47627, 0.55], ['Delta', 48300, 0.6], ['Lambda', 50024, 0.3], ['Epsilon', 51149, 1]];
export const NEPTUNE_RINGS: Narrow[] = [['Galle', 41900, 0.2], ['Le Verrier', 53200, 0.7], ['Arago', 57200, 0.35], ['Adams', 62933, 1]];
const narrowRings = (list: Narrow[], req: number, note: string) => ({
  note, circles: list.map(([, km, a]) => ({ r: km / req, color: [205, 215, 225, Math.round(255 * a)] as [number, number, number, number] })),
});

// ---------------------------------------------------------------- Uranus from JWST: temperature and charged gas against height
const W = 288, TOP = 30, H = 170, LEFT = 34, GAP = 16, PW = (W - LEFT - GAP - 8) / 2, ALT = 5200;
const yOf = (km: number) => TOP + (1 - km / ALT) * H;
const T0 = 380, T1 = 500;
const PANELS = [
  { name: 'Temperature', unit: 'K', col: 1, pos: (v: number) => (v - T0) / (T1 - T0), ticks: [[400, '400'], [440, '440'], [480, '480']] as [number, string][] },
  { name: 'H₃⁺ ions', unit: '% of peak', col: 4, pos: (v: number) => v, ticks: [[0, '0'], [0.5, '50'], [1, '100']] as [number, string][] },
];
const xOf = (i: number, v: number) => LEFT + i * (PW + GAP) + PANELS[i].pos(v) * PW;
type Row = (typeof URANUS_PROFILE)[number];
export const uranusAt = (km: number): Row => URANUS_PROFILE.reduce((a, b) => (Math.abs(b[0] - km) < Math.abs(a[0] - km) ? b : a));
const readout = (r: Row) => `<b>${r[0].toLocaleString('en-US')} km up</b><br>${r[1]} K (${r[1] - 273} °C), ${r[2]} to ${r[3]} K around most of the planet · ions ${Math.round(r[4] * 100)}% of their peak`;
export function uranusChart(): string {
  const band = [...URANUS_PROFILE.map((r) => `${xOf(0, r[2]).toFixed(1)},${yOf(r[0]).toFixed(1)}`), ...[...URANUS_PROFILE].reverse().map((r) => `${xOf(0, r[3]).toFixed(1)},${yOf(r[0]).toFixed(1)}`)].join(' ');
  const panels = PANELS.map((p, i) => `<text x="${LEFT + i * (PW + GAP)}" y="11" class="t">${p.name}</text><text x="${LEFT + i * (PW + GAP)}" y="22">${p.unit}</text>
      ${p.ticks.map(([v, l]) => `<line x1="${xOf(i, v)}" x2="${xOf(i, v)}" y1="${TOP}" y2="${TOP + H}" class="g"/><text x="${xOf(i, v)}" y="${TOP + H + 12}" text-anchor="middle">${l}</text>`).join('')}
      ${i === 0 ? `<polygon points="${band}"/>` : ''}
      <polyline points="${URANUS_PROFILE.map((r) => `${xOf(i, r[p.col]).toFixed(1)},${yOf(r[0]).toFixed(1)}`).join(' ')}"/>
      <circle r="4" cx="0" cy="0" visibility="hidden"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" role="img" aria-label="Temperature and ion density above Uranus’s equator, 475 to 5,025 km up, measured by JWST">
      ${[5000, 4000, 3000, 2000, 1000].map((a) => `<line x1="${LEFT}" x2="${W - 6}" y1="${yOf(a)}" y2="${yOf(a)}" class="g"/><text x="${LEFT - 4}" y="${yOf(a) + 3}" text-anchor="end">${a}</text>`).join('')}
      ${panels}<line x1="${LEFT}" x2="${W - 6}" y1="0" y2="0" class="c chart-cross" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readout(uranusAt(3625))}</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>km</th><th>K</th><th>range, K</th><th>ions, %</th></tr>${URANUS_PROFILE.filter((_, i) => i % 2 === 0).map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}–${r[3]}</td><td>${Math.round(r[4] * 100)}</td></tr>`).join('')}</table></details>
    <p class="hint">Height in km above the clouds. Move over the chart to read values. The James Webb telescope watched the planet’s edge for 15 hours on 19 Jan 2025, while it turned almost once, close to the equator. Line: the middle value all the way around; shaded: 8 of every 10 places. The ions are what is left when sunlight and falling particles break up hydrogen. Source: ${link('https://doi.org/10.1029/2025GL119304', 'Tiranti et al. 2026')}, ${link('https://zenodo.org/records/17036023', 'Zenodo')} (CC BY 4.0).</p>`;
}
export function wireUranusChart(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), read = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !read || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), y = ((e.clientY - box.top) / box.height) * (TOP + H + 18);
    const r = uranusAt((1 - (y - TOP) / H) * ALT), py = String(yOf(r[0]));
    line.setAttribute('y1', py); line.setAttribute('y2', py); line.setAttribute('visibility', 'visible');
    svg.querySelectorAll('circle').forEach((c, i) => { c.setAttribute('cx', String(xOf(i, r[PANELS[i].col]))); c.setAttribute('cy', py); c.setAttribute('visibility', 'visible'); });
    read.innerHTML = readout(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

const depthPanel = (p: Outer) => ({ id: 'depth', title: 'Temperature by depth', html: () => depthChart(p), wire: wireDepthChart(p) });

// ---------------------------------------------------------------- the planets
const tilt = (m: typeof SATURN_MAGNET) => (90 - m.poles.north[1]).toFixed(0);
const DRIFT = `It turns at its own speed, a little slower than the clouds, so it slips almost 5° a day west across this map. Its day is only known to about 20 seconds, so which way it points is known for just two periods: a year or so around the 1989 flyby, and roughly (to 40° or so) the months around June 2023, when the James Webb telescope saw an aurora near its south magnetic pole (${link('https://doi.org/10.1038/s41550-025-02507-9', 'Melin et al. 2025')}). At other times its east–west place is a guess.`;
const TURNED = `Measured by Voyager 2 in 1986, and turned here to where it points at the selected time. That became possible in 2025, when Hubble’s record of the auroras gave the length of a day to a fraction of a second (${link('https://doi.org/10.1038/s41550-025-02492-z', 'Lamy et al. 2025')}).`;
const COLORS = 'Colors are stretched to show faint detail, and differently each year: compare shapes between years, not colors.';

export const SATURN: Giant = {
  id: 'saturn', name: 'Saturn', radiusKm: 60268, flat: 54364 / 60268, magnet: SATURN_MAGNET,
  linesNote: 'In Globe view they arch through space to scale: zoom out to see them. The outermost three reach the orbits of Enceladus, Dione and Rhea. Saturn’s field lines up with its spin almost perfectly, which no theory fully explains. A compass there points south.',
  measures: [
    fieldMeasure(SATURN_MAGNET, 0.9, 'Cassini’s last orbits, 2017', `It varies only with latitude in this model, because no tilt could be measured. Source: ${link('https://doi.org/10.1126/science.aat5434', 'Dougherty et al. 2018')} (“Cassini 11” model).`),
    glowMeasure((lat) => glowAt('saturn', lat), [80, 92], 'Voyager 1 and 2, Nov 1980 and Aug 1981', 'The north was cooler: it was coming out of winter.'),
    windMeasure(WINDS.saturn, 450, 'Hubble, average of 2018–2025', `Measured by following clouds between Hubble images. Blank where clouds could not be followed. Source: ${link('https://zenodo.org/records/18362806', 'Félix-Bellmunt, Zenodo')} (CC BY 4.0).`),
    {
      id: 'upper', label: 'Upper atmosphere temperature', short: 'Upper atmosphere', unit: 'K', when: 'Cassini, 33 places, Jan 2016 – Aug 2017', domain: [340, 590], digits: 0,
      ramp: [[40, 14, 60], [110, 35, 120], [190, 65, 140], [245, 140, 160], [255, 235, 225]],
      value: saturnUpper, grid: [360, 180], smooth: false,
      note: `Each dot is one place where Cassini watched a star set behind the planet, about 1,800 km up or higher. The dots are drawn 5° wide to be visible; nothing between them was measured. It is hottest near 60° north and south, around the auroras. Source: ${link('https://doi.org/10.1038/s41550-020-1060-0', 'Brown et al. 2020')}, supplementary table 1.`,
    },
  ],
  rings: {
    sheet: {
      inner: RING_0 / SATURN_KM, outer: (RING_0 + (blocked.length - 1) * RING_STEP) / SATURN_KM, steps: blocked.length,
      rgba: (r) => { const b = ringBlocks(r * SATURN_KM); return [Math.round(120 + 110 * b), Math.round(110 + 100 * b), Math.round(96 + 78 * b), Math.round(255 * b)]; },
    },
    note: `To scale, in Globe view. How solid each part looks is measured: Voyager 2 watched a star flicker behind the rings in 1981 (${link('https://pds-rings.seti.org/holdings/volumes/VG_28xx/VG_2801/', 'PDS Ring-Moon Systems Node')}). The color is ours. Shadows are left out.`,
  },
  extras: [shadowExtra('saturn', 'Saturn', 60268, 54364 / 60268, 'Only around Saturn’s equinoxes, every 15 years, do more than the inner moons line up; the last one was in May 2025.'), ...SATURN_EXTRAS],
  charts: [depthPanel('saturn'), ...SATURN_CHARTS],
  credits: `Clouds: ${OPAL_LINK}, one map a year since 2018, taken from Earth orbit. Black was out of view: behind the rings (the band, and all of the south in 2018 and 2019) or turned away. ${COLORS}`,
};
export const URANUS: Giant = {
  id: 'uranus', name: 'Uranus', radiusKm: 25559, flat: 24973 / 25559, magnet: URANUS_MAGNET, turn: fieldTurn, extras: [shadowExtra('uranus', 'Uranus', 25559, 24973 / 25559, 'Uranus lies on its side, so this happens only in the years around its equinoxes: last in 2007, next about 2049.'), ...URANUS_EXTRAS],
  linesNote: `In Globe view they arch through space to scale: zoom out to see them. The outermost reach Miranda’s orbit. The magnetic axis tilts ${tilt(URANUS_MAGNET)}° from the spin axis and misses the planet’s center by a third of its radius. ${TURNED}`,
  measures: [
    { ...fieldMeasure(URANUS_MAGNET, 1.3, 'Voyager 2, 24 Jan 1986', `From one flyby, so only its broad shape is known. ${TURNED} Source: ${link('https://doi.org/10.1029/JA092iA13p15329', 'Connerney et al. 1987')} (“Q3” model).`), turns: true },
    glowMeasure((lat) => glowAt('uranus', lat), [51, 56], 'Voyager 2, Jan 1986', 'Though the sun had shone on the south pole for 20 years, the dark north was just as warm. Colder bands circle both halves near 35°. Good to about half a degree.'),
    windMeasure(WINDS.uranus, 270, 'Keck and Gemini telescopes, 2012–2014', `Blank south of 46°S, where it was winter and no clouds could be followed. The curve assumes both halves match. Source: ${link('https://arxiv.org/abs/1512.05009', 'Sromovsky et al. 2015')}, fit 1.`),
  ],
  rings: narrowRings(URANUS_RINGS, 25559, `Ten narrow rings, in Globe view, at their true distances (${link('https://nssdc.gsfc.nasa.gov/planetary/factsheet/uranringfact.html', 'NASA fact sheet')}). Drawn thicker and brighter than they are: most are under 10 km wide and dark as coal. Two faint outer rings are left out.`),
  charts: [depthPanel('uranus'), { id: 'jwst', title: 'JWST: heat above the clouds', html: uranusChart, wire: wireUranusChart }, ...URANUS_CHARTS],
  credits: `Clouds: ${OPAL_LINK}, one map a year since 2014, taken from Earth orbit. Uranus lies on its side: the north has been in summer sunlight, and the black south turned away, in every map. ${COLORS}`,
};
export const NEPTUNE: Giant = {
  id: 'neptune', name: 'Neptune', radiusKm: 24764, flat: 24341 / 24764, magnet: NEPTUNE_MAGNET, turn: neptuneTurn, extras: [shadowExtra('neptune', 'Neptune', 24764, 24341 / 24764, 'Rare: Neptune’s moons must line up with the sun.'), ...NEPTUNE_EXTRAS],
  linesNote: `In Globe view they arch through space to scale: zoom out to see them. The magnetic axis tilts ${tilt(NEPTUNE_MAGNET)}° from the spin axis and misses the planet’s center by about half its radius. ${DRIFT}`,
  measures: [
    { ...fieldMeasure(NEPTUNE_MAGNET, 1.2, 'Voyager 2, 25 Aug 1989', `From one flyby, so only its broad shape is known. ${DRIFT} Source: ${link('https://doi.org/10.1029/91JA01165', 'Connerney et al. 1991')} (“O8” model).`), turns: true },
    glowMeasure((lat) => glowAt('neptune', lat), [52, 60], 'Voyager 2, Aug 1989', 'It is warmest at the equator and toward the south pole, then in summer, with a cold band near 50°S. Blank in the far north, which was out of view.'),
    windMeasure(WINDS.neptune, 400, 'Voyager 2, 1989', `A smooth curve through the speeds of clouds, which scatter widely around it; it assumes both halves match, and is cut off at 70°. Source: Sromovsky et al. 1993, as given in ${link('https://doi.org/10.1016/j.icarus.2018.04.009', 'Tollefson et al. 2018')}.`),
  ],
  rings: narrowRings(NEPTUNE_RINGS, 24764, `Four of the rings, in Globe view, at their true distances (${link('https://nssdc.gsfc.nasa.gov/planetary/factsheet/nepringfact.html', 'NASA fact sheet')}). Drawn far brighter than they are: they are mostly dust. The outer one, Adams, has thicker arcs that are left out.`),
  charts: [depthPanel('neptune'), ...NEPTUNE_CHARTS],
  credits: `Clouds: ${OPAL_LINK}, one map or two a year since 2015, taken from Earth orbit. The black north is turned away from us, in winter. ${COLORS}`,
};
