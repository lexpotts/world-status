import { expect, test } from 'vitest';
import { parsePasses, passesUrl, sizeFromH } from '../../server/asteroids.mjs';
const fields = ['des', 'cd', 'dist', 'v_rel', 'h', 'diameter', 'fullname'];
test('passes: time in UTC, distance in Moon distances, size from brightness or measured', () => {
  const rows = parsePasses({ signature: {}, fields, data: [['2026 YJ1', '2026-Dec-18 01:48', '0.000487', '9.19', '29.607', null, '       (2026 YJ1)'], ['99942', '2029-Apr-13 21:46', '0.000254', '7.42', '19.7', '0.34', ' 99942 Apophis (2004 MN4)'], ['x', 'bad', '1', '1', null, null, 'x']] });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ name: '2026 YJ1', t: Date.UTC(2026, 11, 18, 1, 48), ld: 0.19, kms: 9.2 });
  expect(rows[1]).toMatchObject({ name: '99942 Apophis (2004 MN4)', sizeM: [340, 340] });
  expect(parsePasses({ signature: {}, count: 0 })).toEqual([]); expect(() => parsePasses({})).toThrow();
});
test('an asteroid of brightness 22 is about 110 to 240 m', () => expect(sizeFromH(22)).toEqual([110, 240]));
test('asks for a week before to 30 days after', () => expect(passesUrl(Date.UTC(2026, 11, 24))).toContain('date-min=2026-12-17&date-max=2027-01-23'));
