import type { DeckDef } from './types';
import { esc, json } from './util';

// Asteroids passing close to Earth around the selected time, from JPL's list of close approaches.
export interface Pass { name: string; t: number; ld: number; kms: number; sizeM: [number, number] }
interface Passes { rows: Pass[] }
const DAY = 86400_000;
/** 14 → "14 m"; 1250 → "1.3 km". */
const meters = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : m >= 10 ? `${Math.round(m)} m` : `${m.toFixed(1)} m`);
const size = ([a, b]: [number, number]) => (b / a < 1.2 ? `about ${meters(a)}` : `${meters(a)} to ${meters(b)}`);
export function passesCard(d: Passes, now: number): string {
  const next = d.rows.filter((r) => r.t >= now).slice(0, 5), past = d.rows.filter((r) => r.t < now).slice(-3).reverse();
  const row = (r: Pass) => `<div class="kv"><span>${esc(r.name)}<br><span class="dim small">${new Date(r.t).toISOString().slice(0, 16).replace('T', ' ')} · ${size(r.sizeM)}</span></span><b>${r.ld < 1 ? `<span style="color:#ffb86b">${r.ld.toFixed(2)}</span>` : r.ld.toFixed(1)} × Moon</b></div>`;
  const list = (title: string, rows: Pass[]) => (rows.length ? `<p class="dim small">${title}</p>${rows.map(row).join('')}` : '');
  return `<h4>Asteroids passing close</h4>${list('Coming up', next)}${list('Just passed', past)}${next.length + past.length ? '' : '<p class="dim small">None known around this time. Before about 2000 few small ones were found.</p>'}
    <p class="dim small">Distance from Earth’s center, in Moon distances (384,400 km); orange is nearer than the Moon. Times are UTC. Sizes are guesses from brightness. The few that hit, such as 2008 TC3, aren’t in this list, and many small ones are only found as they pass.</p>`;
}
export const asteroids: DeckDef<Passes> = {
  id: 'asteroids', name: 'Asteroids passing close', group: 'Space', kind: 'deck', defaultOn: false,
  desc: 'Asteroids that come within five times the Moon’s distance, from a week before the selected time to 30 days after. Shown as a list.',
  source: { label: 'NASA/JPL Center for Near-Earth Object Studies', url: 'https://cneos.jpl.nasa.gov/ca/' },
  history: 'Any date since 1900, but small ones were rarely found before about 2000.', refreshMs: 6 * 3600_000,
  load: (ctx) => json(`/api/asteroids${ctx.time ? `?time=${ctx.time.toISOString()}` : ''}`),
  count: (d, now) => { const n = d.rows.find((r) => r.t >= now); return n ? `next in ${n.t - now < DAY ? `${Math.max(1, Math.round((n.t - now) / 3600_000))} h` : `${Math.round((n.t - now) / DAY)} days`}` : `${d.rows.length} passes`; },
  render: () => null, cardOnly: true,
  card: (d, ctx) => passesCard(d, ctx.now.getTime()),
};
