import type { Row } from './feeds';
import { esc } from './util';

// One player for the whole app. Nothing plays until a station is pressed, and the stream comes straight
// from the station, so it sees the listener's address, as with any web radio.
interface Station { name: string; url: string; tags?: string; lang?: string; kbps?: number }
let audio: HTMLAudioElement | null = null;
let playing: { url: string; state: 'connecting' | 'playing' | 'failed' } | null = null;

export function stopRadio() {
  playing = null;
  if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; } // load() lets go of the connection
}
export function toggleRadio(url: string, changed: () => void) {
  const again = playing?.url === url && playing.state !== 'failed';
  stopRadio();
  if (!again && /^https:\/\//i.test(url)) {
    const me = (audio = new Audio()), now = (playing = { url, state: 'connecting' as 'connecting' | 'playing' | 'failed' });
    const to = (state: typeof now.state) => { if (playing === now && now.state !== state) { now.state = state; changed(); } };
    me.addEventListener('playing', () => to('playing'));
    me.addEventListener('waiting', () => to('connecting'));
    me.addEventListener('error', () => to('failed'));
    me.src = url;
    me.play().catch(() => to('failed'));
    setTimeout(() => { if (playing === now && now.state === 'connecting' && !me.currentTime) { me.pause(); me.removeAttribute('src'); me.load(); to('failed'); } }, 20_000);
  }
  changed();
}
const STATE = { connecting: 'connecting…', playing: 'playing', failed: 'won’t play here: off the air, or it only allows its own player' };
export function radioCard(r: Row): string {
  const list = (r.stations ?? []) as Station[], where = [r.region, r.country].filter(Boolean).map((x) => esc(String(x))).join(', ');
  return `<b>${list.length === 1 ? 'Radio station' : `${r.n} radio stations`}</b> <span class="dim">${where}${r.vague ? ' · place not known' : ''}</span>
    <div class="radio">${list.map((s) => {
      const st = playing?.url === s.url ? playing.state : null, on = st === 'playing' || st === 'connecting', more = [s.tags, s.lang, s.kbps && `${s.kbps} kbit/s`].filter(Boolean).map((x) => esc(String(x))).join(' · ');
      return `<button data-act="radio" data-url="${esc(s.url)}" aria-pressed="${on}"><i>${on ? '■' : '▶'}</i><span>${esc(s.name)}<small>${st ? STATE[st] : more}</small></span></button>`;
    }).join('')}</div>${r.n > list.length ? `<p class="hint">The ${list.length} most played of ${r.n}.</p>` : ''}`;
}
