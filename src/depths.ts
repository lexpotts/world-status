// Temperature by depth on Saturn, Uranus and Neptune, side by side: Voyager 2's radio signal bent through each atmosphere.
import { link } from './giants';
import { DEPTHS } from './outer.gen';

export type Outer = keyof typeof DEPTHS;
const NAME: Record<Outer, string> = { saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune' };
const PAPER: Record<Outer, [string, string, string]> = {
  saturn: ['26 Aug 1981', 'https://doi.org/10.1086/113820', 'Lindal et al. 1985'],
  uranus: ['24 Jan 1986', 'https://doi.org/10.1029/JA092iA13p14987', 'Lindal et al. 1987'],
  neptune: ['25 Aug 1989', 'https://doi.org/10.1029/GL017i010p01733', 'Lindal et al. 1990'],
};
const W = 288, TOP = 24, H = 210, LEFT = 40, RIGHT = 8, T0 = 40, T1 = 160, P0 = -1, P1 = 4; // log10 mbar
const xOf = (k: number) => LEFT + ((k - T0) / (T1 - T0)) * (W - LEFT - RIGHT);
const yOf = (mbar: number) => TOP + ((Math.log10(mbar) - P0) / (P1 - P0)) * H;
type Row = [number, number];
/** The reading nearest a pressure (in mbar), judged on the chart's logarithmic scale. */
export const depthAt = (p: Outer, mbar: number): Row => DEPTHS[p].reduce((a, b) => (Math.abs(Math.log(b[0] / mbar)) < Math.abs(Math.log(a[0] / mbar)) ? b : a));
const bar = (mbar: number) => (mbar >= 1000 ? `${(mbar / 1000).toFixed(1)} bar` : mbar >= 10 ? `${mbar.toFixed(0)} mbar` : `${mbar.toFixed(1)} mbar`);
const readout = (p: Outer, r: Row) => `<b>At ${bar(r[0])}</b><br>${r[1].toFixed(0)} K (${(r[1] - 273.15).toFixed(0)} °C) on ${NAME[p]}`;
export const coldest = (p: Outer): Row => DEPTHS[p].reduce((a, b) => (b[1] < a[1] ? b : a));

export function depthChart(p: Outer): string {
  const all = (Object.keys(DEPTHS) as Outer[]).sort((a) => (a === p ? 1 : -1)); // this planet's line on top
  const table = [1, 10, 100, 300, 1000, 2000, 6000].map((v) => depthAt(p, v)).filter((r, i, l) => l.indexOf(r) === i);
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" role="img" aria-label="Temperature against pressure in ${NAME[p]}’s atmosphere, with the other two planets for comparison">
      <text x="${LEFT}" y="11" class="t">Temperature <tspan class="u">K</tspan></text>
      ${([[0.1, '0.1 mbar'], [1, '1'], [10, '10'], [100, '100'], [1000, '1 bar'], [10000, '10']] as [number, string][]).map(([v, l]) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${yOf(v)}" y2="${yOf(v)}" class="${v === 1000 ? 'z' : 'g'}"/><text x="${LEFT - 4}" y="${yOf(v) + 3}" text-anchor="end">${l.replace('0.1 mbar', '0.1')}</text>`).join('')}
      <text x="${LEFT - 4}" y="11" text-anchor="end">mbar</text>
      ${[60, 80, 100, 120, 140].map((k) => `<line x1="${xOf(k)}" x2="${xOf(k)}" y1="${TOP}" y2="${TOP + H}" class="g"/><text x="${xOf(k)}" y="${TOP + H + 12}" text-anchor="middle">${k}</text>`).join('')}
      ${all.map((q) => {
        const end = DEPTHS[q][DEPTHS[q].length - 1];
        return `<polyline class="${q === p ? '' : 'other'}" points="${DEPTHS[q].map((r) => `${xOf(r[1]).toFixed(1)},${yOf(r[0]).toFixed(1)}`).join(' ')}"/><text x="${xOf(end[1])}" y="${yOf(end[0]) + 11}" text-anchor="middle" class="${q === p ? 't' : ''}">${NAME[q]}</text>`;
      }).join('')}
      <line class="c chart-cross" x1="${LEFT}" x2="${W - RIGHT}" y1="0" y2="0" visibility="hidden"/><circle r="4" cx="0" cy="0" visibility="hidden"/>
    </svg>
    <p class="hint chart-read">${readout(p, coldest(p))}: the coldest it gets</p>
    <details><summary>As a table</summary><table class="probe"><tr><th>pressure</th><th>K</th><th>°C</th></tr>${table.map((r) => `<tr><td>${bar(r[0])}</td><td>${r[1].toFixed(0)}</td><td>${(r[1] - 273.15).toFixed(0)}</td></tr>`).join('')}</table></details>
    <p class="hint">Depth is given as pressure, since there is no ground: 1 bar is about the pressure at sea level on Earth, and lower on the chart is deeper. Move over the chart to read values. Voyager 2’s radio signal bent as it passed through the air on its way behind the planet on ${PAPER[p][0]}: one place, one day. Source: ${link(PAPER[p][1], PAPER[p][2])}, from ${link(`https://atmos.nmsu.edu/planetary_datasets/${p}_temppres.html`, 'NASA PDS Atmospheres')}.</p>`;
}
export const wireDepthChart = (p: Outer) => (root: ParentNode) => {
  const svg = root.querySelector<SVGSVGElement>('.chart-svg'), read = root.querySelector<HTMLElement>('.chart-read'), line = root.querySelector<SVGLineElement>('.chart-cross'), dot = root.querySelector<SVGCircleElement>('circle');
  if (!svg || !read || !line || !dot) return;
  const show = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect(), y = ((e.clientY - box.top) / box.height) * (TOP + H + 18);
    const r = depthAt(p, 10 ** (P0 + ((y - TOP) / H) * (P1 - P0))), py = String(yOf(r[0]));
    line.setAttribute('y1', py); line.setAttribute('y2', py); line.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', String(xOf(r[1]))); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
    read.innerHTML = readout(p, r);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
};
