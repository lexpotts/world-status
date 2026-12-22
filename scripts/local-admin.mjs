// Vite plugin: keeps the management page and /api/admin on this computer when the app is served to
// the network. The relay itself only trusts loopback connections, but everything proxied through
// Vite reaches it from loopback, so the check has to happen here, on the real client address.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Is this request for something only this computer may use? Parsed the way the relay parses it. */
export function isAdminPath(url) {
  let p;
  try { p = decodeURIComponent(new URL(url, 'http://localhost').pathname).toLowerCase(); } catch { return true; }
  p = p.replace(/\/{2,}/g, '/');
  return /^\/api\/admin(\/|$)/.test(p) || /^\/admin(\.html|\/|$)/.test(p);
}
export function guard(req, res, next) {
  if (LOOPBACK.has(req.socket.remoteAddress) || !isAdminPath(req.url)) return next();
  res.statusCode = 403;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('The management page only works on the computer running World Status.');
}
export const localAdmin = () => ({
  name: 'local-admin',
  configureServer: (s) => { s.middlewares.use(guard); },
  configurePreviewServer: (s) => { s.middlewares.use(guard); },
});
