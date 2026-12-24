// Jupiter: dated cloud maps, and what spacecraft and telescopes measured there: the magnetic field
// (Juno), heat below the clouds (Juno), the upper atmosphere (Keck) and one probe's way down (Galileo).
// Data is baked by scripts/gen-jupiter.py. No map drawing here; see main.ts.
// Longitudes are System III, east positive; latitudes planetocentric; lengths in Jupiter's equatorial radii.
import { CLOUD_MAPS, DEEP_HEAT, JRM33_ROWS, PROBE, UPPER_TEMP } from './jupiter.gen';
import { shadowExtra } from './shadows';
import { JUPITER_CHARTS, JUPITER_EXTRAS } from './jupiter-extras';
import { WARMTH, WIND } from './jupiter-extras.gen';
import { glowIn, glowMeasure, windMeasure } from './outer';
import { link, magnet, makeField, OPAL_LINK, type Giant, type Measure, type RGB } from './giants';

// ---------------------------------------------------------------- magnetic field (JRM33)
/** How far out each set of lines crosses the magnetic equator, and its color. Io orbits at 5.9. */
const SHELLS: [number, RGB][] = [[1.5, [255, 120, 90]], [2.2, [255, 190, 90]], [3.2, [190, 230, 110]], [4.4, [90, 220, 190]], [5.9, [90, 170, 255]]];
const MAGNET = magnet(makeField(JRM33_ROWS, 2021), 66854 / 71492, SHELLS); // spins itself 6.5% flat

// ---------------------------------------------------------------- measured maps
/** Microwave brightness temperature of the 2° band at a latitude, K; null poleward of 60°. */
export function deepHeat(lat: number): number | null {
  const row = DEEP_HEAT.find(([c]) => lat >= c - 1 && lat < c + 1);
  return row ? row[1] : null;
}
const upper = Uint8Array.from(atob(UPPER_TEMP), (c) => c.charCodeAt(0));
/** Upper-atmosphere temperature, K; null where nothing was measured. */
export function upperTemp(lon: number, lat: number): number | null {
  const x = Math.floor(((((lon + 180) % 360) + 360) % 360) / 2), y = Math.min(89, Math.max(0, Math.floor((lat + 90) / 2)));
  const b = upper[y * 180 + x];
  return b ? 500 + 4 * (b - 1) : null;
}

const MEASURES: Measure[] = [
  {
    id: 'field', label: 'Magnetic field strength', short: 'Magnetic field', unit: 'gauss', when: 'Juno, 2016–2021', domain: [0, 22], digits: 1,
    ramp: [[18, 16, 60], [48, 52, 150], [70, 120, 215], [130, 190, 240], [235, 248, 255]],
    value: MAGNET.strength, grid: [180, 90], smooth: true,
    note: `Strength at the 1-bar level (about the cloud tops) in the JRM33 model, built from Juno’s magnetometer. Earth’s surface field is 0.25 to 0.65 gauss. The bright patch just south of the equator near 85°W is the “Great Blue Spot”: a knot of field, invisible to the eye. Source: ${link('https://doi.org/10.1029/2021JE007055', 'Connerney et al. 2022')}.`,
  },
  glowMeasure((lat) => glowIn(WARMTH, 5, lat), [116, 125], 'Voyager 1 and 2, 1979', 'At Jupiter the dark belts and bright zones show up in it: the band near 17°N was coldest. Not measured poleward of 60°.', 'near 0.3 bar: just above the ammonia clouds'),
  windMeasure(WIND, 150, 'Hubble, average of 1995–1998', `Bands blow in turn with and against the spin, on the edges of the belts and zones. The jets hardly change from year to year. The fastest here, near 21°N, is known to reach over 150 m/s. Measured by following clouds. Source: ${link('https://doi.org/10.1006/icar.2001.6646', 'García-Melendo & Sánchez-Lavega 2001')}, by way of ${link('https://atmos.nmsu.edu/planetary_datasets/jupiterjovian_winds.html', 'NMSU')}.`),
  {
    id: 'heat', label: 'Heat below the clouds', short: 'Microwave brightness', unit: 'K', when: 'Juno, average of orbits 1–61 (2016–2024)', domain: [800, 860], digits: 0,
    ramp: [[45, 14, 20], [120, 35, 30], [205, 85, 35], [250, 165, 75], [255, 240, 205]],
    value: (_lon, lat) => deepHeat(lat), grid: [1, 180], smooth: false,
    note: `How brightly each band glows at 0.6 GHz, Juno’s deepest-seeing microwave channel (far below the clouds). It is not a thermometer reading: ammonia soaks up microwaves, so a dim band can be cooler or just richer in ammonia. Averaged around the planet, so it only varies with latitude; not published poleward of 60°. Source: ${link('https://zenodo.org/records/24273635', 'Zhang et al., Zenodo')} (CC BY 4.0).`,
  },
  {
    id: 'upper', label: 'Upper atmosphere temperature', short: 'Upper atmosphere', unit: 'K', when: 'one night, 25 Jan 2017', domain: [500, 1300], digits: 0,
    ramp: [[40, 14, 60], [110, 35, 120], [190, 65, 140], [245, 140, 160], [255, 235, 225]],
    value: upperTemp, grid: [180, 90], smooth: false,
    note: `Temperature of the glowing H₃⁺ gas hundreds of km above the clouds. Measured from Earth with the Keck II telescope in Hawaii, not by a spacecraft. Blank areas (two thirds of the planet) were not measured. A pulse of solar wind had just hit, so it was hotter than usual. Source: ${link('https://zenodo.org/records/14061030', 'O’Donoghue et al. 2025, Zenodo')} (CC BY 4.0).`,
  },
];
export { CLOUD_MAPS };

// ---------------------------------------------------------------- the Galileo probe's readings
type ProbeRow = (typeof PROBE)[number];
export const fmtNum = (v: number) => {
  if (v >= 100) return String(Math.round(v));
  if (v >= 0.01) return String(+v.toPrecision(3));
  const e = Math.floor(Math.log10(v)), sup = [...String(e)].map((c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]).join('');
  return `${(v / 10 ** e).toFixed(1)}×10${sup}`;
};
const W = 288, TOP = 30, H = 210, LEFT = 34, GAP = 12, PW = (W - LEFT - GAP * 2 - 6) / 3, ALT: [number, number] = [-150, 1050];
const yOf = (alt: number) => TOP + ((ALT[1] - alt) / (ALT[1] - ALT[0])) * H;
interface Panel { name: string; unit: string; col: 1 | 2 | 3; ticks: [number, string][]; pos: (v: number) => number }
const logPos = (a: number, b: number) => (v: number) => (Math.log10(v) - a) / (b - a);
const PANELS: Panel[] = [
  { name: 'Temperature', unit: 'K', col: 2, pos: (v) => v / 1000, ticks: [[0, '0'], [500, '500'], [1000, '1000']] },
  { name: 'Pressure', unit: 'bar', col: 1, pos: logPos(-10, 2), ticks: [[1e-8, '10⁻⁸'], [1e-4, '10⁻⁴'], [1, '1']] },
  { name: 'Density', unit: 'kg/m³', col: 3, pos: logPos(-11, 1), ticks: [[1e-9, '10⁻⁹'], [1e-5, '10⁻⁵'], [1e-1, '0.1']] },
];
const xOf = (p: Panel, i: number, v: number) => LEFT + i * (PW + GAP) + p.pos(v) * PW;
export const probeAt = (alt: number): ProbeRow => PROBE.reduce((a, b) => (Math.abs(b[0] - alt) < Math.abs(a[0] - alt) ? b : a));
const readout = (r: ProbeRow) => `<b>${Math.abs(r[0]) < 1 ? 'At' : `${Math.abs(r[0]).toFixed(0)} km ${r[0] < 0 ? 'below' : 'above'}`} the 1-bar level</b><br>${Math.round(r[2])} K (${Math.round(r[2] - 273.15)} °C) · ${fmtNum(r[1])} bar · ${fmtNum(r[3])} kg/m³`;
/** Temperature, pressure and density against height: three charts sharing one height axis. */
export function probeChart(): string {
  const panels = PANELS.map((p, i) => {
    const x0 = LEFT + i * (PW + GAP);
    return `<text x="${x0}" y="11" class="t">${p.name}</text><text x="${x0}" y="22">${p.unit}</text>
      ${p.ticks.map(([v, l], k) => `<line x1="${xOf(p, i, v)}" x2="${xOf(p, i, v)}" y1="${TOP}" y2="${TOP + H}" class="g"/><text x="${xOf(p, i, v)}" y="${TOP + H + 12}" text-anchor="${k === p.ticks.length - 1 && i === 0 ? 'end' : 'middle'}">${l}</text>`).join('')}
      <polyline points="${PROBE.map((r) => `${xOf(p, i, r[p.col]).toFixed(1)},${yOf(r[0]).toFixed(1)}`).join(' ')}"/>
      <circle r="4" cx="${x0}" cy="0" data-i="${i}" visibility="hidden"/>`;
  }).join('');
  const table = [1000, 500, 200, 50, 0, -50, -132].map(probeAt);
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" role="img" aria-label="Temperature, pressure and density measured by the Galileo probe from 1,029 km above to 133 km below the 1-bar level">
      ${[1000, 750, 500, 250, 0].map((a) => `<line x1="${LEFT}" x2="${W - 6}" y1="${yOf(a)}" y2="${yOf(a)}" class="${a ? 'g' : 'z'}"/><text x="${LEFT - 4}" y="${yOf(a) + 3}" text-anchor="end">${a}</text>`).join('')}
      ${panels}<line x1="${LEFT}" x2="${W - 6}" y1="0" y2="0" class="c chart-cross" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readout(probeAt(0))}</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>km</th><th>K</th><th>bar</th><th>kg/m³</th></tr>${table.map((r) => `<tr><td>${Math.round(r[0])}</td><td>${Math.round(r[2])}</td><td>${fmtNum(r[1])}</td><td>${fmtNum(r[3])}</td></tr>`).join('')}</table></details>
    <p class="hint">Height in km above the 1-bar level (the brighter line, Jupiter’s stand-in for a surface). Move over the chart to read values. The probe fell for 61 minutes on 7 Dec 1995 at 6.4°N and stopped answering at 22 bar. One place, one day: it happened to fall into an unusually dry, clear spot. Source: ${link('https://atmos.nmsu.edu/PDS/data/gp_0001/', 'Galileo Probe ASI, NASA PDS')}.</p>`;
}
export function wireProbeChart(root: ParentNode) {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), read = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross');
  if (!svg || !read || !line) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), y = ((e.clientY - box.top) / box.height) * (TOP + H + 18);
    const r = probeAt(ALT[1] - ((y - TOP) / H) * (ALT[1] - ALT[0])), py = String(yOf(r[0]));
    line.setAttribute('y1', py); line.setAttribute('y2', py); line.setAttribute('visibility', 'visible');
    svg.querySelectorAll('circle').forEach((c, i) => { c.setAttribute('cx', String(xOf(PANELS[i], i, r[PANELS[i].col]))); c.setAttribute('cy', py); c.setAttribute('visibility', 'visible'); });
    read.innerHTML = readout(r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
}

export const JUPITER: Giant = {
  id: 'jupiter', name: 'Jupiter', radiusKm: 71492, flat: 66854 / 71492, magnet: MAGNET, measures: MEASURES,
  linesNote: `In Globe view they arch through space to scale: zoom out to see them. The outermost reach Io’s orbit. Farther out, trapped gas stretches the field into a disk this model leaves out. The magnetic axis tilts ${(90 - MAGNET.poles.north[1]).toFixed(0)}° from the spin axis. Jupiter’s compass points south.`,
  credits: `Clouds: ${OPAL_LINK}, one map a year since 2015, taken from Earth orbit; and Cassini’s flyby in 2000 (NASA/JPL/Space Science Institute). Black at the poles was out of view.`,
  charts: [{ id: 'galileo', title: 'Galileo probe: on the way down', html: probeChart, wire: wireProbeChart }, ...JUPITER_CHARTS], extras: [shadowExtra('jupiter', 'Jupiter', 71492, 66854 / 71492, 'You would see it from Earth about 35 to 55 minutes later, when the light arrives.'), ...JUPITER_EXTRAS], sideTurn: 130,
};
