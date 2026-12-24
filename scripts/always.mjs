// npm run always: the relay (which records ships, aircraft and the rest) and the phone copy, kept running.
// Restarts either one if it stops. If something else already serves a port, it waits and takes over when that ends.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const say = (name, text) => console.log(`${new Date().toLocaleTimeString()}  ${name}: ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const answering = (port) => new Promise((done) => {
  const s = net.connect({ port, host: '127.0.0.1' });
  const end = (yes) => { s.destroy(); done(yes); };
  s.once('connect', () => end(true)); s.once('error', () => end(false)); s.setTimeout(2000, () => end(false));
});
/** Wait before starting again: 2 s, doubling to a minute while it keeps failing at once. */
export const backoff = (fails) => Math.min(60_000, 2000 * 2 ** Math.max(0, fails - 1));

async function keep({ name, port, args }, running) {
  for (let fails = 0, waiting = false; ; ) {
    if (await answering(port)) {
      if (!waiting) say(name, `already running on port ${port}; this will take over when that stops`);
      waiting = true; await sleep(10_000); continue;
    }
    waiting = false;
    const began = Date.now(), child = spawn(process.execPath, args, { stdio: 'inherit' });
    running.add(child);
    say(name, `started on port ${port}`);
    const code = await new Promise((r) => { child.once('exit', r); child.once('error', () => r('could not start')); });
    running.delete(child);
    fails = Date.now() - began > 60_000 ? 1 : fails + 1;
    say(name, `stopped (${code}); starting again in ${backoff(fails) / 1000} s`);
    await sleep(backoff(fails));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const vite = fileURLToPath(new URL('./bin/vite.js', import.meta.resolve('vite/package.json'))), running = new Set();
  const stop = () => { for (const c of running) c.kill(); process.exit(0); };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
  await new Promise((r) => spawn(process.execPath, [vite, 'build', '--logLevel', 'warn'], { stdio: 'inherit' }).once('exit', r)); // if it fails, the last build is served
  console.log('Keep this window open. Ctrl+C stops everything. Nothing is recorded while the computer sleeps.');
  keep({ name: 'relay', port: 8787, args: ['--env-file-if-exists=.env', 'server/index.mjs'] }, running);
  keep({ name: 'phone copy', port: 4173, args: [vite, 'preview', '--host', '0.0.0.0', '--port', '4173', '--strictPort'] }, running);
}
