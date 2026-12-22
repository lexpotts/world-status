// Serving to the network must not hand out the admin page or its actions.
import { expect, test, vi } from 'vitest';
import { guard, isAdminPath } from '../../scripts/local-admin.mjs';

test('spots admin paths however they are written', () => {
  for (const u of ['/api/admin', '/api/admin/prune', '/api/admin?x=1', '/api/x/../admin/prune', '/api/%2e%2e/api/admin', '/api/%61dmin', '/api//admin', '/api\\admin', '/admin.html', '/ADMIN.html', '/admin', '/%']) {
    expect(isAdminPath(u), u).toBe(true);
  }
  for (const u of ['/', '/api/ships', '/assets/admin-abc.js', '/api/tiles/gfw/1/2/3.png?from=a']) expect(isAdminPath(u), u).toBe(false);
});
test('other devices get 403, this computer gets through', () => {
  const run = (remoteAddress, url) => {
    const res = { setHeader: vi.fn(), end: vi.fn(), statusCode: 200 }, next = vi.fn();
    guard({ url, socket: { remoteAddress } }, res, next);
    return next.mock.calls.length ? 'ok' : res.statusCode;
  };
  expect(run('192.168.1.50', '/api/admin/prune')).toBe(403);
  expect(run('192.168.1.50', '/api/ships')).toBe('ok');
  expect(run('::ffff:127.0.0.1', '/api/admin')).toBe('ok');
});
