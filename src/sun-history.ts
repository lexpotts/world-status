import { esc, fmt, json } from './util';

// The Sun's activity as two charts: sunspots by month since 1749, and X-rays over the last week.
type Spot = [t: number, count: number, smooth: number | null];
export interface SunHistory { spots: Spot[]; ahead: [t: number, count: number, low: number, high: number][]; xray: [t: number, flux: number][]; flares: [t: number, flux: number][]; to: number }

const DAY = 86400_000, W = 288, LEFT = 30, RIGHT = 8, TOP = 24, H = 96, PLOT = W - LEFT - RIGHT;
/** Pictures of the Sun in this app begin here (NASA's SDO). */
export const FIRST_IMAGE = Date.UTC(2010, 5, 2);
const month = (t: number) => new Date(t).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const stamp = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
export const flareClass = (f: number) => { const i = Math.max(0, Math.min(4, Math.floor(Math.log10(f) + 8 + 1e-9))); return `${'ABCMX'[i]}${(f / 10 ** (i - 8)).toFixed(1)}`; };
const nearest = <T extends [number, ...unknown[]]>(rows: T[], t: number) => rows.reduce<T | null>((a, r) => (!a || Math.abs(r[0] - t) < Math.abs(a[0] - t) ? r : a), null);
const go = (t: number, text: string) => (t >= FIRST_IMAGE && t <= Date.now() ? ` <button class="link" data-jump="${t}">${text}</button>` : '');
const points = (rows: [number, number][]) => rows.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

// ---------------------------------------------------------------- sunspots
export type Span = 'recent' | 'all';
const SPOT_TOP = 400;
export const spotWindow = (d: SunHistory, span: Span): [number, number] => [span === 'all' ? d.spots[0][0] : Date.UTC(1985, 0), Math.max(d.to, d.ahead.at(-1)?.[0] ?? 0)];
export function spotAt(d: SunHistory, t: number): string {
  const last = d.spots.at(-1)!, a = t > last[0] + 16 * DAY ? nearest(d.ahead, t) : null;
  if (a) return `<b>${month(a[0])}</b>: about ${Math.round(a[1])} expected (likely ${Math.round(a[2])} to ${Math.round(a[3])})`;
  const s = nearest(d.spots, t)!;
  return `<b>${month(s[0])}</b>: sunspot number ${fmt(Math.round(s[1]))}${s[2] != null ? `, ${Math.round(s[2])} averaged over a year` : ''}.${go(s[0] + 14 * DAY, 'See the Sun then')}`;
}
export function spotChart(d: SunHistory, span: Span, shown: number): string {
  const [a, b] = spotWindow(d, span), x = (t: number) => LEFT + ((t - a) / (b - a)) * PLOT, y = (v: number) => TOP + (1 - Math.min(v, SPOT_TOP) / SPOT_TOP) * H;
  const rows = d.spots.filter((r) => r[0] >= a), years = span === 'all' ? [1750, 1800, 1850, 1900, 1950, 2000] : [1990, 2000, 2010, 2020, 2030];
  const smooth = rows.filter((r) => r[2] != null).map((r): [number, number] => [x(r[0]), y(r[2]!)]), last = d.spots.at(-1)![0], ahead = d.ahead.filter((r) => r[0] > last);
  return `<div class="seg" role="group" aria-label="Years shown">${(['recent', 'all'] as Span[]).map((k) => `<button data-sun-span="${k}" aria-pressed="${k === span}">${k === 'all' ? 'Since 1749' : 'Since 1985'}</button>`).join('')}</div>
    <svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" data-sun="spots" role="img" aria-label="Sunspots by month, rising and falling about every 11 years">
      <text x="${LEFT}" y="12" class="t">Sunspot number <tspan class="u">by month; blue: averaged over a year</tspan></text>
      ${[0, 100, 200, 300, 400].map((v) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${LEFT - 4}" y="${y(v) + 3}" text-anchor="end">${v}</text>`).join('')}
      ${years.map((v) => [v, x(Date.UTC(v, 0))]).filter(([, at]) => at >= LEFT && at <= W - RIGHT).map(([v, at]) => `<text x="${Math.min(at, W - RIGHT - 9).toFixed(1)}" y="${TOP + H + 13}" text-anchor="middle">${v}</text>`).join('')}
      <polyline class="other" style="opacity:${span === 'all' ? 0.35 : 0.6}" points="${points(rows.map((r) => [x(r[0]), y(r[1])]))}"/>
      ${ahead.length ? `<polygon points="${points([...ahead.map((r): [number, number] => [x(r[0]), y(r[3])]), ...[...ahead].reverse().map((r): [number, number] => [x(r[0]), y(r[2])])])}"/><polyline stroke-dasharray="3 3" points="${points(ahead.map((r) => [x(r[0]), y(r[1])]))}"/>` : ''}
      <polyline points="${points(smooth)}"/>
      <line class="now" x1="${x(shown)}" x2="${x(shown)}" y1="${TOP}" y2="${TOP + H}"/><line class="c chart-cross" y1="${TOP}" y2="${TOP + H}" visibility="hidden"/>
    </svg><p class="hint chart-read">${spotAt(d, Math.min(shown, last))}</p>`;
}

// ---------------------------------------------------------------- X-rays, on the scale flares are named by
const X0 = -8, X1 = -3;
export const xrayWindow = (d: SunHistory): [number, number] => [d.to - 7 * DAY, d.to];
export function xrayAt(d: SunHistory, t: number): string {
  const flare = nearest(d.flares, t), r = nearest(d.xray, t);
  if (flare && Math.abs(flare[0] - t) < 1.5 * 3600_000) return `<b>${flareClass(flare[1])} flare</b> at its peak, ${stamp(flare[0])}.${go(flare[0], 'See the Sun then')}`;
  return r && Math.abs(r[0] - t) < 3 * 3600_000 ? `<b>${flareClass(r[1])}</b> at ${stamp(r[0])}.${go(r[0], 'See the Sun then')}` : `Nothing recorded around ${stamp(t)}.`;
}
export function xrayChart(d: SunHistory): string {
  const [a, b] = xrayWindow(d), x = (t: number) => LEFT + ((t - a) / (b - a)) * PLOT, y = (f: number) => TOP + (1 - (Math.max(X0, Math.min(X1, Math.log10(f))) - X0) / (X1 - X0)) * H;
  if (!d.xray.length) return '<p class="hint">X-rays: nothing recorded for this week. This app keeps them from the day it first ran.</p>';
  const runs: [number, number][][] = []; // a gap in the record stays a gap in the line
  d.xray.forEach((r, i) => { if (!i || r[0] - d.xray[i - 1][0] > 3600_000) runs.push([]); runs.at(-1)!.push([x(r[0]), y(r[1])]); });
  const days = Array.from({ length: 8 }, (_, i) => Math.ceil(a / DAY) * DAY + i * DAY).filter((t) => t <= b), top = d.flares.reduce<[number, number] | null>((m, r) => (!m || r[1] > m[1] ? r : m), null);
  return `<svg viewBox="0 0 ${W} ${TOP + H + 18}" class="chart-svg" data-sun="xray" role="img" aria-label="X-rays from the Sun over seven days; flares are spikes">
      <text x="${LEFT}" y="12" class="t">X-rays, 7 days <tspan class="u">each letter is 10 times stronger</tspan></text>
      ${['A', 'B', 'C', 'M', 'X'].map((c, i) => `<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(10 ** (X0 + i))}" y2="${y(10 ** (X0 + i))}" class="g"/><text x="${LEFT - 6}" y="${y(10 ** (X0 + i + 0.5)) + 3}" text-anchor="end">${c}</text>`).join('')}
      ${days.map((t) => `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${TOP + H}" y2="${TOP + H + 3}" class="z"/>`).join('')}
      ${days.filter((t) => t + DAY / 2 < b).map((t) => `<text x="${x(t + DAY / 2).toFixed(1)}" y="${TOP + H + 13}" text-anchor="middle">${new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</text>`).join('')}
      ${runs.map((r) => `<polyline points="${points(r)}"/>`).join('')}
      ${top ? `<circle cx="${x(top[0]).toFixed(1)}" cy="${y(top[1]).toFixed(1)}" r="4"/>` : ''}
      <line class="c chart-cross" y1="${TOP}" y2="${TOP + H}" visibility="hidden"/>
    </svg><p class="hint chart-read">${top ? `Strongest flare: ${xrayAt(d, top[0])}` : 'No flares listed in this week.'}</p>`;
}

const link = (u: string, t: string) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)}</a>`;
let span: Span = 'recent', kept: { key: string; data: SunHistory } | null = null;
/** Fills `box` with both charts for the selected moment (null = now). */
export async function showSunHistory(box: HTMLElement, time: Date | null) {
  const key = time?.toISOString() ?? `live ${Math.floor(Date.now() / 600_000)}`;
  if (kept?.key !== key) {
    if (box.dataset.key === key) return; // already on its way
    if (!box.innerHTML) box.innerHTML = '<p class="hint">Loading…</p>';
    box.dataset.key = key;
    try { kept = { key, data: await json<SunHistory>(`/api/sun-history${time ? `?time=${time.toISOString()}` : ''}`) }; }
    catch (e: any) { if (box.isConnected && box.dataset.key === key) { delete box.dataset.key; box.innerHTML = `<p class="hint">The charts couldn’t be loaded: ${esc(e.message ?? e)}</p>`; } return; }
    if (!box.isConnected || box.dataset.key !== key) return; // another moment or world was chosen meanwhile
  }
  const d = kept.data, draw = () => {
    box.innerHTML = `${spotChart(d, span, time?.getTime() ?? d.to)}${xrayChart(d)}
      <p class="hint">Move over a chart, or tap it, to read values. Sunspots come and go about every 11 years, and flares with them. The dashed part is NOAA’s forecast. Sunspot number: ${link('https://www.sidc.be/SILSO/', 'SILSO, Royal Observatory of Belgium')} (CC BY-NC 4.0). X-rays and forecast: ${link('https://www.swpc.noaa.gov/products/solar-cycle-progression', 'NOAA SWPC')}.</p>`;
    box.querySelectorAll<HTMLElement>('[data-sun-span]').forEach((b) => b.addEventListener('click', () => { span = b.dataset.sunSpan as Span; draw(); }));
    box.querySelectorAll<SVGSVGElement>('svg[data-sun]').forEach((svg) => {
      const read = svg.nextElementSibling as HTMLElement, cross = svg.querySelector<SVGLineElement>('.chart-cross')!, spots = svg.dataset.sun === 'spots';
      const show = (e: PointerEvent) => {
        const r = svg.getBoundingClientRect(), px = Math.max(LEFT, Math.min(W - RIGHT, ((e.clientX - r.left) / r.width) * W)), [a, b] = spots ? spotWindow(d, span) : xrayWindow(d), t = a + ((px - LEFT) / PLOT) * (b - a);
        cross.setAttribute('x1', String(px)); cross.setAttribute('x2', String(px)); cross.setAttribute('visibility', 'visible');
        read.innerHTML = spots ? spotAt(d, t) : xrayAt(d, t);
      };
      svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
    });
  };
  draw();
}
