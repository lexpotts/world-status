import { describe, expect, test } from 'vitest';
import { FIRST_IMAGE, flareClass, spotAt, spotChart, xrayAt, xrayChart, type SunHistory } from '../../src/sun-history';

const D = 86400_000, to = Date.UTC(2026, 11, 24, 12);
const month = (y: number, m: number) => Date.UTC(y, m);
const d: SunHistory = {
  spots: [[month(1749, 0), 96.7, null], [month(2001, 10), 170, 180.3], [month(2014, 3), 112, 116.4], [month(2026, 10), 67, null]],
  ahead: [[month(2026, 11), 60, 50, 70], [month(2030, 11), 8, 0, 13]],
  xray: [[to - 6 * D, 2e-7], [to - 6 * D + 600_000, 3e-7], [to - D, 5e-6]], flares: [[to - 2 * D, 2.3e-5], [to - D, 5e-6]], to,
};
describe('the Sun’s activity charts', () => {
  test('flare classes', () => expect([1.5e-8, 1e-7, 1.5e-6, 2.3e-5, 1.2e-3].map(flareClass)).toEqual(['A1.5', 'B1.0', 'C1.5', 'M2.3', 'X12.0']));
  test('reading a month: counted, averaged, or only forecast; a link only where there are pictures', () => {
    expect(spotAt(d, month(2014, 3) + 3 * D)).toMatch(/April 2014<\/b>: sunspot number 112, 116 averaged.*data-jump/);
    expect(spotAt(d, month(2001, 10))).not.toContain('data-jump'); expect(month(2001, 10)).toBeLessThan(FIRST_IMAGE);
    expect(spotAt(d, month(2031, 0))).toMatch(/December 2030<\/b>: about 8 expected/);
  });
  test('reading X-rays: a flare nearby wins; gaps say so', () => {
    expect(xrayAt(d, to - 2 * D + 3600_000)).toMatch(/M2\.3 flare/); expect(xrayAt(d, to - 6 * D)).toMatch(/<b>B2\.0<\/b>/); expect(xrayAt(d, to - 4 * D)).toMatch(/Nothing recorded/);
  });
  test('drawn without broken numbers; a gap breaks the line; empty weeks say why', () => {
    for (const html of [spotChart(d, 'all', to), spotChart(d, 'recent', to), spotChart({ ...d, ahead: [] }, 'recent', to), xrayChart(d)]) expect(html).not.toMatch(/NaN|Infinity|undefined/);
    expect(xrayChart(d).match(/<polyline/g)).toHaveLength(2);
    expect(xrayChart({ ...d, xray: [], flares: [] })).toMatch(/nothing recorded/);
  });
});
