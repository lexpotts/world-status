// Server management page: reads /api/admin from the relay and renders status, keys, usage
// against limits, archive/cache sizes and recorder jobs. Actions POST with X-WS-Admin.
import './admin.css';

interface Limit { window: number; max: number; used: number; pct: number; text: string; source?: 'counted' | 'provider' }
interface Service {
  id: string; label: string; unit: string; last24h: { n: number; errors: number };
  hourly: [number, number, number][]; limit: Limit | null;
  lastOk?: number; lastError?: { t: number; status: number; message: string }; extra?: { remaining?: number; at?: number };
}
interface Admin {
  server: { startedAt: number; uptimeS: number; node: string; pid: number; host: string; port: number; platform: string; memory: { rss: number; heapUsed: number }; recorder: boolean; aircraftRefreshS: number };
  keys: { env: string[]; service: string; unlocks: string; get: string; limit: string; configured: boolean }[];
  services: Service[];
  identities: { vessels: number; vesselChanges: number; aircraft: number; aircraftCallsigns: number };
  ais: { enabled: boolean; connected: boolean; connecting: boolean; messages: number; vessels: number; error: string | null; attempts: number; lastMessageAt: number | null; nextRetryAt: number | null };
  storage: {
    db: { file: string; fileBytes: number | null; archiveBytes: number; maxBytes: number; tiers: Record<string, number>;
      snapshots: { source: string; n: number; oldest: number; newest: number; bytes: number; tier: string; keepDays: number | null }[];
      series: { source: string; n: number; oldest: number; newest: number; tier: string; keepDays: number | null }[] };
    disk: { dir: string; bytes: number; files: { name: string; kind: string; bytes: number; modified: number }[] };
    memory: { entries: { key: string; ageS: number | null; bytes: number; pending: boolean }[]; tiles: { count: number; bytes: number } };
  };
  jobs: { name: string; everyMs: number; lastRun?: number; lastOk?: number; lastError?: { t: number; message: string } | null; durationMs?: number; running?: boolean; runs?: number; nextRun: number | null }[];
}

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// ---- formatting
export function bytes(n: number | null | undefined) {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}
export function dur(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(s < 36000 ? 1 : 0)} h`;
  return `${(s / 86400).toFixed(s < 864000 ? 1 : 0)} d`;
}
const ago = (t?: number | null) => (t ? `${dur(Date.now() - t)} ago` : '—');
const until = (t?: number | null) => (!t ? '—' : t <= Date.now() ? 'due' : `in ${dur(t - Date.now())}`);
const day = (t?: number | null) => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '—');
const keep = (d: number | null) => (d == null ? 'forever' : `${d} days`);
const n = (x: number) => x.toLocaleString('en-US');

/** Status for a fraction of a limit: label always shown alongside the color. */
export function level(pct: number) {
  return pct >= 0.9 ? { cls: 'critical', label: 'near limit' } : pct >= 0.6 ? { cls: 'warning', label: 'watch' } : { cls: 'good', label: 'ok' };
}

// ---- charts (inline SVG; hover via the shared tooltip)
function meter(l: Limit) {
  const pct = Math.min(1, l.pct);
  const lv = level(l.pct);
  return `<div class="meter-row"><div class="meter" role="meter" aria-valuemin="0" aria-valuemax="${l.max}" aria-valuenow="${l.used}" aria-label="${esc(l.text)}">
      <span class="fill ${lv.cls}" style="width:${(pct * 100).toFixed(1)}%"></span></div>
    <span class="status ${lv.cls}"><i></i>${lv.label}</span></div>
    <div class="small"><b>${n(l.used)}</b> <span class="dim">/ ${n(l.max)} ${esc(l.text)}</span></div>`;
}
function hourlyBars(rows: [number, number, number][]) {
  const W = 168, H = 30, gap = 1, bw = W / rows.length - gap;
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const bars = rows.map(([t, req, err], i) => {
    const x = i * (bw + gap);
    const hReq = req ? Math.max(2, (req / max) * H) : 0, hErr = err ? Math.max(2, (err / max) * H) : 0;
    const tip = `${new Date(t).toISOString().slice(11, 13)}:00 UTC — ${n(req)} request${req === 1 ? '' : 's'}${err ? `, ${n(err)} error${err === 1 ? '' : 's'}` : ''}`;
    return `<g data-tip="${esc(tip)}"><rect x="${x}" y="0" width="${bw + gap}" height="${H}" fill="transparent"/>` +
      (req ? `<rect class="req" x="${x}" y="${H - hReq}" width="${bw}" height="${hReq}" rx="1"/>` : '') +
      (err ? `<rect class="err" x="${x}" y="${H - hErr}" width="${bw}" height="${hErr}" rx="1"/>` : '') + '</g>';
  }).join('');
  return `<svg class="hours" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Requests per hour, last 24 hours">${bars}<line x1="0" x2="${W}" y1="${H - 0.5}" y2="${H - 0.5}" class="base"/></svg>`;
}
const TIER_ORDER = ['small', 'medium', 'large'] as const;
const TIER_NOTE: Record<string, string> = { small: 'kept forever', medium: '30–90 days', large: '7 days, trimmed first' };
function tierBar(tiers: Record<string, number>, max: number, total: number) {
  const parts = TIER_ORDER.map((t) => [t, tiers[t] ?? 0] as const);
  const segs = parts.filter(([, b]) => b > 0).map(([t, b]) =>
    `<span class="seg ${t}" style="width:${Math.max(0.6, (b / max) * 100)}%" data-tip="${t}: ${bytes(b)} (${TIER_NOTE[t]})"></span>`).join('');
  return `<div class="tier-head"><b>${bytes(total)}</b> <span class="dim">of ${bytes(max)} cap · ${((total / max) * 100).toFixed(1)}% used</span></div>
    <div class="stackbar" role="img" aria-label="Archive size by tier">${segs}</div>
    <div class="legend">${parts.map(([t, b]) => `<span><i class="sw ${t}"></i>${t} <b>${bytes(b)}</b> <span class="dim">· ${TIER_NOTE[t]}</span></span>`).join('')}</div>`;
}

// ---- sections
function tile(label: string, value: string, sub = '') {
  return `<div class="tile"><div class="dim small">${label}</div><div class="big">${value}</div><div class="dim small">${sub}</div></div>`;
}
function render(a: Admin) {
  const db = a.storage.db;
  $('#sub').textContent = `Relay ${a.server.host}:${a.server.port} · Node ${a.server.node} · ${a.server.platform} · pid ${a.server.pid}`;
  $('#tiles').innerHTML = [
    tile('Uptime', dur(a.server.uptimeS * 1000), `since ${day(a.server.startedAt)} UTC`),
    tile('Relay memory', bytes(a.server.memory.rss), `heap ${bytes(a.server.memory.heapUsed)}`),
    tile('Archive', bytes(db.archiveBytes), `${((db.archiveBytes / db.maxBytes) * 100).toFixed(1)}% of ${bytes(db.maxBytes)} cap`),
    tile('Disk cache', bytes(a.storage.disk.bytes), `${a.storage.disk.files.length} files`),
    tile('Recorder', a.server.recorder ? 'on' : 'off', a.server.recorder ? `${a.jobs.filter((j) => j.lastError).length} job errors` : 'WS_RECORD=0'),
    tile('Ships (AIS)', !a.ais.enabled ? 'no key' : a.ais.connected ? 'connected' : a.ais.connecting ? 'connecting…' : 'feed down',
      !a.ais.enabled ? 'set AISSTREAM_KEY'
        : a.ais.connected ? `${n(a.ais.vessels)} vessels · ${n(a.ais.messages)} msgs`
          : `${esc(a.ais.error ?? 'waiting for handshake')}${a.ais.nextRetryAt ? ` · retry ${until(a.ais.nextRetryAt)}` : ''} · attempt ${a.ais.attempts}`),
  ].join('');

  $('#keys').innerHTML = `<thead><tr><th>Service</th><th>Variable</th><th>Status</th><th>Unlocks</th><th>Limit</th><th></th></tr></thead><tbody>` +
    a.keys.map((k) => `<tr><td>${esc(k.service)}</td><td><code>${k.env.map(esc).join('</code> + <code>')}</code></td>
      <td><span class="status ${k.configured ? 'good' : 'off'}"><i></i>${k.configured ? 'set' : 'not set'}</span></td>
      <td>${esc(k.unlocks)}</td><td class="dim">${esc(k.limit)}</td>
      <td><a href="${esc(k.get)}" target="_blank" rel="noopener">${k.configured ? 'manage' : 'get a key'} ↗</a></td></tr>`).join('') + '</tbody>';

  $('#usage').innerHTML = `<thead><tr><th>Service</th><th class="num">Last 24 h</th><th>Limit</th><th>Requests per hour (24 h)</th><th>Last OK</th><th>Last error</th></tr></thead><tbody>` +
    a.services.map((s) => {
      const remaining = s.extra?.remaining != null ? `<div class="small dim">${s.limit?.source === 'provider' ? 'Usage from OpenSky’s own count: ' : 'OpenSky reports '}<b>${n(s.extra.remaining)}</b> credits left</div>` : '';
      return `<tr><td>${esc(s.label)}</td>
        <td class="num">${n(s.last24h.n)}${s.last24h.errors ? ` <span class="errtxt">(${n(s.last24h.errors)} failed)</span>` : ''}</td>
        <td class="limit">${s.limit ? meter(s.limit) : '<span class="dim small">no published limit</span>'}${remaining}</td>
        <td>${hourlyBars(s.hourly)}</td>
        <td class="small">${ago(s.lastOk)}</td>
        <td class="small">${s.lastError ? `<span class="errtxt">${esc(s.lastError.message)}</span><div class="dim">${ago(s.lastError.t)}</div>` : '<span class="dim">none</span>'}</td></tr>`;
    }).join('') + '</tbody>';

  const id = a.identities;
  $('#identities').innerHTML = `<thead><tr><th>Table</th><th class="num">Rows</th><th>What it holds</th></tr></thead><tbody>` + ([
    ['vessels', id.vessels, 'Every ship heard: latest name, type, call sign, IMO, size, destination, first/last seen'],
    ['vessel_changes', id.vesselChanges, 'Renames, new call signs, IMO or type changes'],
    ['aircraft', id.aircraft, 'Every aircraft (ICAO address): latest callsign, country of registration, first/last seen'],
    ['aircraft_callsigns', id.aircraftCallsigns, 'Every callsign each aircraft has used'],
  ] as const).map(([t, c, d]) => `<tr><td><code>${t}</code></td><td class="num">${n(c)}</td><td class="dim small">${d}</td></tr>`).join('') + '</tbody>';
  $('#tierbar').innerHTML = tierBar(db.tiers, db.maxBytes, db.archiveBytes);
  const snaps = [...db.snapshots].sort((x, y) => TIER_ORDER.indexOf(x.tier as any) - TIER_ORDER.indexOf(y.tier as any) || y.bytes - x.bytes);
  $('#archive').innerHTML = `<thead><tr><th>Source</th><th>Tier</th><th class="num">Snapshots</th><th class="num">Size</th><th class="num">Avg</th><th>Oldest</th><th>Newest</th><th>Kept</th></tr></thead><tbody>` +
    (snaps.length ? snaps.map((r) => `<tr><td><code>${esc(r.source)}</code></td><td><i class="sw ${r.tier}"></i> ${r.tier}</td>
      <td class="num">${n(r.n)}</td><td class="num">${bytes(r.bytes)}</td><td class="num dim">${bytes(Math.round(r.bytes / r.n))}</td>
      <td class="small">${day(r.oldest)}</td><td class="small">${day(r.newest)}</td><td class="small dim">${keep(r.keepDays)}</td></tr>`).join('')
      : '<tr><td colspan="8" class="dim">Nothing archived yet — the recorder starts within a minute of the relay.</td></tr>') + '</tbody>';
  $('#series').innerHTML = `<thead><tr><th>Source</th><th class="num">Rows</th><th>Oldest</th><th>Newest</th><th>Kept</th></tr></thead><tbody>` +
    (db.series.length ? db.series.map((r) => `<tr><td><code>${esc(r.source)}</code></td><td class="num">${n(r.n)}</td><td class="small">${day(r.oldest)}</td><td class="small">${day(r.newest)}</td><td class="small dim">${keep(r.keepDays)}</td></tr>`).join('')
      : '<tr><td colspan="5" class="dim">No series yet.</td></tr>') + '</tbody>';

  $('#diskdir').innerHTML = `<code>${esc(a.storage.disk.dir)}</code> · ${bytes(a.storage.disk.bytes)}`;
  $('#disk').innerHTML = `<thead><tr><th>File</th><th>Kind</th><th class="num">Size</th><th>Modified</th></tr></thead><tbody>` +
    a.storage.disk.files.map((f) => `<tr><td><code>${esc(f.name)}</code></td><td class="dim">${esc(f.kind)}</td><td class="num">${bytes(f.bytes)}</td><td class="small">${ago(f.modified)}</td></tr>`).join('') + '</tbody>';

  const mem = a.storage.memory;
  const memTotal = mem.entries.reduce((x, e) => x + e.bytes, 0);
  $('#memsum').textContent = `${mem.entries.length} cached responses (~${bytes(memTotal)}) · ${n(mem.tiles.count)} proxied tiles (${bytes(mem.tiles.bytes)}). Sizes are estimates.`;
  $('#memory').innerHTML = `<thead><tr><th>Key</th><th class="num">Size</th><th>Age</th></tr></thead><tbody>` +
    (mem.entries.length ? mem.entries.map((e) => `<tr><td><code>${esc(e.key)}</code>${e.pending ? ' <span class="dim small">(loading)</span>' : ''}</td><td class="num">${bytes(e.bytes)}</td><td class="small">${e.ageS == null ? '—' : dur(e.ageS * 1000)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="dim">Empty.</td></tr>') + '</tbody>';

  $('#recsum').textContent = a.server.recorder ? 'Archives history in the background. Each job goes through the same caches as the app, so it stays inside every service’s budget.' : 'Recorder is off (WS_RECORD=0).';
  $('#jobs').innerHTML = `<thead><tr><th>Job</th><th>Every</th><th>Last run</th><th class="num">Took</th><th>Status</th><th>Next</th><th></th></tr></thead><tbody>` +
    a.jobs.map((j) => {
      const st = j.running ? '<span class="status warning"><i></i>running</span>'
        : j.lastError ? `<span class="status critical"><i></i>error</span> <span class="errtxt small">${esc(j.lastError.message)}</span>`
          : j.lastOk ? '<span class="status good"><i></i>ok</span>' : '<span class="dim">not run yet</span>';
      return `<tr><td>${esc(j.name)}</td><td class="dim">${dur(j.everyMs)}</td><td class="small">${ago(j.lastRun)}</td>
        <td class="num small">${j.durationMs != null ? dur(j.durationMs) : '—'}</td><td>${st}</td><td class="small">${a.server.recorder ? until(j.nextRun) : '—'}</td>
        <td><button class="small-btn" data-action="run-job" data-name="${esc(j.name)}" ${j.running ? 'disabled' : ''}>Run now</button></td></tr>`;
    }).join('') + '</tbody>';
}

// ---- data + actions
let timer = 0;
async function load() {
  try {
    const r = await fetch('/api/admin', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    render(await r.json());
    const c = $('#conn');
    c.textContent = `relay up · ${new Date().toISOString().slice(11, 19)} UTC`;
    c.className = 'pill ok';
  } catch (err: any) {
    const c = $('#conn');
    c.textContent = `relay unreachable (${err.message}) — is npm run dev running?`;
    c.className = 'pill bad';
  }
}
function schedule() {
  clearInterval(timer);
  if (($('#auto') as HTMLInputElement).checked) timer = window.setInterval(load, 10_000);
}
function toast(msg: string, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = bad ? 'show bad' : 'show';
  setTimeout(() => (t.className = ''), 3500);
}
document.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
  if (!b) return;
  const action = b.dataset.action!;
  const q = b.dataset.name ? `?name=${encodeURIComponent(b.dataset.name)}` : '';
  b.disabled = true;
  try {
    const r = await fetch(`/api/admin/${action}${q}`, { method: 'POST', headers: { 'X-WS-Admin': '1' } });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    toast(action === 'prune' ? `Pruned ${j.removed} old entries` : action === 'clear-memory' ? `Cleared ${j.cleared} cached responses` : `Ran ${b.dataset.name}${j.lastError ? ` — error: ${j.lastError.message}` : ''}`, !!j.lastError);
  } catch (err: any) {
    toast(`Failed: ${err.message}`, true);
  } finally {
    b.disabled = false;
    load();
  }
});

// Shared hover tooltip for chart marks (bars, tier segments).
const tip = $('#tip');
document.addEventListener('pointermove', (e) => {
  const el = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null;
  if (!el) { tip.hidden = true; return; }
  tip.textContent = el.dataset.tip!;
  tip.hidden = false;
  const x = Math.min(window.innerWidth - tip.offsetWidth - 8, e.clientX + 12);
  tip.style.transform = `translate(${x}px, ${e.clientY + 14}px)`;
});

$('#refresh').addEventListener('click', load);
$('#auto').addEventListener('change', schedule);
load();
schedule();
