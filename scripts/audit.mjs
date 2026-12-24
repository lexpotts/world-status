// Turns on every Earth layer and every world's maps in a real (headless) browser and reports what happened.
//   npm run audit                     everything, live
//   npm run audit -- layers           Earth layers only          npm run audit -- worlds    other worlds only
//   npm run audit -- layers --time 2026-12-20T12:00              at a past time
//   npm run audit -- layers fires,quakes --json out.json         just these (ids or world ids)
//   npm run audit -- --travel 2026-12-20T12:00                   open live, go to that time and back: does each layer follow?
//   add --phone for a phone-sized screen, --view globe or atlas for another view
// Needs the relay and `vite` running (npm run dev). Uses Edge or Chrome with its own empty profile.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args.splice(i, 2)[1]; };
const phone = args.includes('--phone') && !!args.splice(args.indexOf('--phone'), 1);
const travel = flag('travel'), time = flag('time'), out = flag('json'), view = flag('view') ?? 'mercator', url = flag('url') ?? 'http://localhost:5173/', pagesMax = +(flag('pages') ?? 4);
const what = ['layers', 'worlds'].includes(args[0]) ? [args.shift()] : ['layers', 'worlds'];
const only = args[0]?.split(',');
const EXE = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!EXE) { console.error('No Edge or Chrome found; set BROWSER_PATH.'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-audit-'));
const browser = spawn(EXE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1200,850', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function stop(code) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' }); else browser.kill();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* still closing */ } process.exit(code); }, 600);
}
const guard = setTimeout(() => { console.error('audit: gave up after 9 minutes'); stop(3); }, 9 * 60_000);

const portFile = path.join(profile, 'DevToolsActivePort');
for (let i = 0; i < 60 && !fs.existsSync(portFile); i++) await sleep(200);
await sleep(200);
const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n');
const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath.trim()}`);
await new Promise((r) => (ws.onopen = r));
let id = 0; const wait = new Map(), pages = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); return; }
  const p = pages.get(d.sessionId);
  if (!p) return;
  const e = d.params;
  if (d.method === 'Runtime.exceptionThrown') p.errors.push(e.exceptionDetails.exception?.description?.split('\n').slice(0, 3).join(' | ') ?? e.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && e.type === 'error') p.errors.push(e.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  if (d.method === 'Network.responseReceived') {
    p.requests++;
    const asked = e.response.url;
    if (/\/api\//.test(asked)) p.same.set(asked, (p.same.get(asked) ?? 0) + 1);
    if (e.response.status >= 400) p.failed.push(`${e.response.status} ${e.response.url.slice(0, 200)}`);
  }
};
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });

async function openPage(state) {
  const { result: { browserContextId } } = await send('Target.createBrowserContext');
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const p = { errors: [], failed: [], requests: 0, same: new Map() };
  pages.set(sessionId, p);
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId); await send('Network.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', phone ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: 1200, height: 850, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(!localStorage.getItem('ws:state'))localStorage.setItem('ws:state',${JSON.stringify(JSON.stringify(state))})` }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  p.run = async (js) => {
    const r = await send('Runtime.evaluate', { expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'page error');
    return r.result?.result?.value;
  };
  p.send = (m, a) => send(m, a, sessionId);
  p.close = () => send('Target.disposeBrowserContext', { browserContextId });
  /** Everything logged since the last call. */
  p.take = () => { const r = { errors: [...new Set(p.errors)], failed: p.failed, requests: p.requests, loop: [...p.same].filter(([, n]) => n > 4).map(([u, n]) => `${n} times ${u.replace(/^https?:\/\/[^/]+/, '')}`) }; p.errors = []; p.failed = []; p.requests = 0; p.same = new Map(); return r; };
  for (let i = 0; i < 100; i++) { await sleep(300); if (await p.run('return !!window.__ws?.map?.isStyleLoaded?.() && !!document.querySelector("#body")?.value').catch(() => false)) return p; }
  throw new Error('the app did not start (is `npm run dev` running?)');
}
const settle = `const w=(ms)=>new Promise(r=>setTimeout(r,ms));`;
const globalTime = time;
const setTime = (p, time = globalTime) => time && p.run(`${settle}const [d,t]=${JSON.stringify(time)}.split('T');const i=document.querySelector('#t-date'),r=document.querySelector('#t-hour');i.value=d;i.dispatchEvent(new Event('change',{bubbles:true}));r.value=+(t??'12').slice(0,2);r.dispatchEvent(new Event('input',{bubbles:true}));r.dispatchEvent(new Event('change',{bubbles:true}));await w(1500)`);
const summary = (l) => [...new Set(l.map((f) => f.replace(/\/\d+\/\d+\/\d+(\.\w+)?(?=$|\?)/, '/…').slice(0, 130)))].slice(0, 2);

const results = [];
// Hover text of every object drawn (up to 4,000 per layer): must not throw or show a missing value.
const TIPS = `const bad=new Map();let n=0;const o=__ws.overlay._props;
  for(const l of o.layers.flat(9)){if(!l||!l.props.pickable||!Array.isArray(l.props.data))continue;
    for(const object of l.props.data.slice(0,4000)){n++;let t;try{t=o.getTooltip({object,layer:l,coordinate:null,x:0,y:0})}catch(e){t={html:'THROWS '+e.message}}
      if(!t&&!bad.has(l.id))bad.set(l.id,l.id+': no hover text');
      const m=t&&/THROWS.*|.{0,40}\\b(undefined|NaN|null|Invalid Date|Infinity)\\b.{0,20}/.exec(t.html);if(m&&!bad.has(m[1]??m[0]))bad.set(m[1]??m[0],l.id+': '+m[0])}}
  return{n,bad:[...bad.values()]}`;
// Anything in a scrolling box that sticks out sideways: it gives the panel a sideways scrollbar.
const WIDE = `const off=[...document.querySelectorAll('#selection,#legend,.card,#cards>*,#panel,#planet-panel')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&getComputedStyle(e).visibility!=='hidden'&&r.left<innerWidth&&r.right>innerWidth+1}).map(e=>(e.id||e.className)+' runs off the right edge');
  return [...off,...[...document.querySelectorAll('*')].filter(e=>e.clientWidth>50&&e.scrollWidth>e.clientWidth+1&&/auto|scroll/.test(getComputedStyle(e).overflowX)).map(e=>{const edge=e.getBoundingClientRect().left+e.clientWidth+1,
  c=[...e.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>edge).at(-1);return (e.id||e.className)+' is '+(e.scrollWidth-e.clientWidth)+' px too wide: '+(c?c.tagName.toLowerCase()+' "'+c.textContent.trim().slice(0,50)+'"':'?')})]`;
/** Really click one object of a layer, in the middle of the map, and see whether its card opens. */
async function click(p, lid) {
  if (phone) await p.run(`document.body.classList.add('panel-collapsed')`); // it covers the middle of the map
  const at = await p.run(`${settle}const l=__ws.overlay._props.layers.flat(9).find(l=>l&&l.props.pickable&&l.id.split(':')[0]==='${lid}'&&l.props.getPosition&&l.props.data.length);if(!l)return null;
    const all=l.props.data.map((d,i)=>l.props.getPosition(d,{index:i,data:l.props.data,target:[]})).filter(q=>Math.abs(q[1])<60);const q=${lid.startsWith('sat-') ? 'all.sort((a,b)=>Math.abs(a[1])-Math.abs(b[1]))[0]' : 'all[Math.floor(all.length/2)]'}; // satellites: near the equator, or the map can't center on them
    __ws.map.jumpTo({center:[q[0],q[1]],zoom:${lid.startsWith('sat-') ? 1 : 9}});await w(1500);const s=__ws.map.project([q[0],q[1]]),r=__ws.map.getContainer().getBoundingClientRect();return[s.x+r.left,s.y+r.top]`);
  if (!at) return 'nothing to click';
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  await sleep(1500);
  return p.run(`const s=document.querySelector('#selection'),t=s.innerText.replace(/\\s+/g,' ');const r=s.hidden?'CLICK DID NOTHING':/undefined|NaN|\\bnull\\b/.test(t)?'BAD CARD '+t.slice(0,200):'opens: '+t.slice(0,90);s.querySelector('.close')?.click();${phone ? "document.body.classList.remove('panel-collapsed');" : ''}__ws.map.jumpTo({center:[10,25],zoom:1.6});return r`);
}
/** What a layer shows: the addresses of its map tiles, and its data as text (long lists cut short). */
const SHOWS = (lid) => `const t0=performance.now(),s=()=>__ws.state.status.get('${lid}');await w(500);while(performance.now()-t0<30000){const v=s();if(v&&!v.loading&&(v.at||v.note||v.error))break;await w(100)}await w(200);
  const v=s()??{},src=Object.entries(__ws.map.getStyle().sources).filter(([k])=>k.split(/[:~#]/)[0]==='${lid}').flatMap(([,x])=>x.tiles??[x.url??x.type]),d=__ws.state.data.get('${lid}');
  let text='';try{text=JSON.stringify(d,(k,x)=>/^(fetched|asOf|now|age|time)$/i.test(k)?undefined:x)??''}catch{text='?'}let h=0;for(let i=0;i<text.length;i++)h=(h*31+text.charCodeAt(i))|0;
  return{note:v.note??'',error:v.error??'',src:v.note?'':src.join(' '),data:v.note?'':text.length+':'+h}`;
/** Opens each layer live, picks a past time, and compares it with the same layer opened at that time; then goes back to live. */
async function follow(p, list) {
  const shows = (lid) => p.run(settle + SHOWS(lid)), toggle = (lid) => p.run(`${settle}document.querySelector('.layer[data-id="${lid}"] input').click();await w(200)`);
  for (const lid of list) {
    await toggle(lid); const live = await shows(lid);
    await setTime(p, travel); const went = await shows(lid);
    await toggle(lid); await toggle(lid); const fresh = await shows(lid);
    await p.run(`${settle}document.querySelector('#live-btn').click();await w(900)`); const back = await shows(lid);
    await toggle(lid);
    const log = p.take(), wrong = [];
    for (const k of ['note', 'error', 'src', 'data']) if (went[k] !== fresh[k]) wrong.push(`${k} did not follow: ${went[k].slice(0, 110)} | ${fresh[k].slice(0, 110)}`);
    if (back.note !== live.note || back.error !== live.error) wrong.push(`live again differs: ${live.note || live.error} | ${back.note || back.error}`);
    if (live.src !== back.src && back.src === went.src) wrong.push('still shows the past after going live');
    if (log.errors.length) wrong.push(log.errors[0]);
    results.push({ kind: 'travel', id: lid, result: wrong.length ? 'DID NOT FOLLOW' : 'ok', wrong, live, went, fresh, back });
    console.log(`${wrong.length ? '! ' : '  '}${lid.padEnd(24)} ${wrong.join(' ;; ') || `ok  ${went.note || (went.src !== live.src || went.data !== live.data ? 'changed with the time' : 'same at any time')}`}`);
  }
}
/** Every drawn layer of a world with its data as text, and the map pictures. */
const DRAWN = `const o={};for(const l of __ws.overlay._props.layers.flat(9)){if(!l)continue;let h=0,t='';try{const f=l.props.getPosition,d=l.props.data;t=JSON.stringify([Array.isArray(d)?d:null,l.props.image?.src??null,Array.isArray(d)&&typeof f==='function'?d.map((x,i)=>f(x,{index:i,data:d,target:[]})):null])??''}catch{}
  for(let i=0;i<t.length;i++)h=(h*31+t.charCodeAt(i))|0;o[l.id]=t.length+':'+h}
  for(const[k,x]of Object.entries(__ws.map.getStyle().sources))if(k.startsWith('planet'))o['map '+k]=(x.tiles??[x.url??'']).join(' ').replace(/^blob:.*/,'blob');return o`;
async function followWorld(bid) {
  const p = await openPage({ enabled: [], view: 'globe', body: bid, planetGrid: true, planetFeatures: true, planetCraft: true, rings: true, moons: true });
  await sleep(6000); const live = await p.run(DRAWN);
  await setTime(p, travel); await sleep(6000); const went = await p.run(DRAWN);
  const go = (b) => p.run(`${settle}const e=document.querySelector('#body');e.value='${b}';e.dispatchEvent(new Event('change',{bubbles:true}));await w(1500)`);
  await go(bid === 'moon' ? 'mars' : 'moon'); await go(bid); await sleep(6000);
  const fresh = await p.run(DRAWN), wrong = [...new Set([...Object.keys(went), ...Object.keys(fresh)])].filter((k) => went[k] !== fresh[k]), moved = Object.keys(went).filter((k) => went[k] !== live[k]), log = p.take();
  results.push({ kind: 'travel', id: bid, result: wrong.length || log.errors.length ? 'DID NOT FOLLOW' : 'ok', wrong, moved });
  console.log(`${wrong.length || log.errors.length ? '! ' : '  '}${bid.padEnd(12)} ${wrong.length ? `differs from opening it at that time: ${wrong.map((k) => `${k} (${went[k]?.slice(0, 40)} | ${fresh[k]?.slice(0, 40)})`).join(', ')}` : 'ok'}  moved with the time: ${moved.join(', ') || 'nothing'}${log.errors.length ? `\n      ${log.errors[0]}` : ''}`);
  await p.close();
}
const CLICKABLE = ['aircraft', 'ships', 'tags', 'sat-gps-ops'];
async function layers(ids) {
  const p = await openPage({ enabled: [], known: ids.all, view, body: 'earth' });
  await setTime(p); await sleep(1500); p.take();
  if (travel) { await follow(p, ids.mine); return p.close(); }
  for (const lid of ids.mine) {
    const r = await p.run(`${settle}const row=document.querySelector('.layer[data-id="${lid}"]'),c=row.querySelector('input'),s=()=>__ws.state.status.get('${lid}');
      const t0=performance.now();if(!c.checked)c.click();
      while(performance.now()-t0<30000){const v=s();if(v&&!v.loading&&(v.at||v.note||v.error))break;await w(100)}
      const ms=Math.round(performance.now()-t0),v=s()??{};
      const t1=performance.now();do await w(300);while(!__ws.map.areTilesLoaded()&&performance.now()-t1<8000);
      const slow=!__ws.map.areTilesLoaded();
      return{ms,slow,loading:!!v.loading,note:v.note,error:v.error,text:row.querySelector('.status').textContent,when:row.querySelector('.when').textContent,legend:!!document.querySelector('#legend [data-id="${lid}"]'),tip:row.querySelector('.hist').textContent}`);
    const tips = r.error ? { n: 0, bad: [] } : await p.run(TIPS);
    const wide = await p.run(WIDE);
    const card = CLICKABLE.includes(lid) && !r.note && view === 'mercator' ? await click(p, lid) : '';
    const log = p.take();
    await p.run(`${settle}document.querySelector('.layer[data-id="${lid}"] input').click();await w(150)`);
    const bad = r.error ? `ERROR ${r.error}` : r.loading ? 'STUCK loading' : log.errors.length ? 'PAGE ERROR' : log.loop.length ? `ASKS NONSTOP ${log.loop[0]}` : wide.length ? `TOO WIDE ${wide[0]}` : tips.bad.length ? 'BAD HOVER TEXT' : /[A-Z]{3}/.test(card.slice(0, 5)) ? card : r.note ? 'no data' : r.slow ? 'slow tiles' : 'ok';
    results.push({ kind: 'layer', id: lid, result: bad, ...r, ...log, tips, card });
    console.log(`${bad === 'ok' ? '  ' : '! '}${lid.padEnd(24)} ${String(r.ms).padStart(6)} ms  ${bad}  ${r.text}${r.when ? `  [${r.when}]` : ''}${log.failed.length ? `  ${log.failed.length}/${log.requests} requests failed: ${summary(log.failed).join(' ; ')}` : ''}${tips.n ? `  ${tips.n} hovers` : ''}${tips.bad.length ? ` BAD ${tips.bad.slice(0, 3).join(' ; ')}` : ''}${card ? `  ${card}` : ''}${log.errors.length ? `\n      ${log.errors.slice(0, 2).join('\n      ')}` : ''}`);
  }
  await p.close();
}
async function world(bid) {
  const p = await openPage({ enabled: [], view: view === 'mercator' ? 'globe' : view, body: bid, planetGrid: true, planetFeatures: true, planetCraft: true, rings: true, moons: true });
  await setTime(p); await sleep(4000);
  const say = async (name, r = {}) => {
    const tips = await p.run(TIPS), wide = await p.run(WIDE), log = p.take(), bad = log.errors.length ? 'PAGE ERROR' : log.loop.length ? `ASKS NONSTOP ${log.loop[0]}` : wide.length ? `TOO WIDE ${wide[0]}` : tips.bad.length ? 'BAD HOVER TEXT' : log.failed.length ? 'requests failed' : 'ok';
    results.push({ kind: 'world', id: `${bid}/${name}`, result: bad, ...r, ...log, tips, wide });
    console.log(`${bad === 'ok' ? '  ' : '! '}${`${bid}/${name}`.padEnd(34)} ${bad}${tips.n ? `  ${tips.n} hovers` : ''}${tips.bad.length ? ` BAD ${tips.bad.slice(0, 3).join(' ; ')}` : ''}${log.failed.length ? `  ${log.failed.length}/${log.requests}: ${summary(log.failed).join(' ; ')}` : ''}${log.errors.length ? `\n      ${log.errors.slice(0, 2).join('\n      ')}` : ''}`);
  };
  await say('start');
  for (const [sel, key] of [['input[name=pl]', 'value'], ['input[name=jm]', 'value'], ['[data-extra]', 'extra']]) {
    const vals = await p.run(`return [...document.querySelectorAll('#planet-panel ${sel}')].map(e=>${key === 'extra' ? 'e.dataset.extra' : 'e.value'})`);
    for (const v of vals) {
      await p.run(`${settle}const e=[...document.querySelectorAll('#planet-panel ${sel}')].find(e=>(${key === 'extra' ? 'e.dataset.extra' : 'e.value'})===${JSON.stringify(v)});if(!e)return;e.click();await w(1200);const t=performance.now();while(!__ws.map.areTilesLoaded()&&performance.now()-t<6000)await w(200);`);
      await say(`${sel.match(/pl|jm|extra/)[0].replace('pl', 'map').replace('jm', 'measure')}:${v || 'none'}`);
    }
  }
  await p.close();
}

try {
  const jobs = [];
  const probe = await openPage({ enabled: [], known: [], view, body: 'earth' });
  if (what.includes('layers')) {
    const all = await probe.run(`return [...document.querySelectorAll('.layer')].map(r=>r.dataset.id)`);
    const mine = only ? all.filter((l) => only.includes(l)) : all, n = Math.min(pagesMax, mine.length);
    for (let i = 0; i < n; i++) jobs.push(() => layers({ all, mine: mine.filter((_, k) => k % n === i) }));
  }
  if (what.includes('worlds')) {
    const all = await probe.run(`return [...document.querySelectorAll('#body option')].map(o=>o.value).filter(v=>v!=='earth')`);
    for (const b of all.filter((x) => !only || only.includes(x))) jobs.push(() => (travel ? followWorld(b) : world(b)));
  }
  await probe.close();
  const next = async () => { for (let j; (j = jobs.shift());) await j().catch((e) => { process.exitCode = 1; results.push({ kind: 'job', result: String(e) }); console.log('! ', String(e).slice(0, 300)); }); };
  await Promise.all(Array.from({ length: pagesMax }, next));
  const bad = results.filter((r) => !['ok', 'no data'].includes(r.result));
  console.log(`\n${results.length} checks: ${results.filter((r) => r.result === 'ok').length} ok, ${results.filter((r) => r.result === 'no data').length} without data, ${bad.length} to look at`);
  if (out) fs.writeFileSync(out, JSON.stringify(results, null, 1));
  clearTimeout(guard);
  stop(bad.length ? 1 : 0);
} catch (e) { console.error(e); clearTimeout(guard); stop(2); }
