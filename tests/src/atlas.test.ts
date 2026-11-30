import { describe, expect, test } from 'vitest';
import { labelsKey } from '../../src/atlas';
import { antisolar, nightCenter } from '../../src/layers';

describe('Atlas cache: what it draws must be part of its key', () => {
  const label = { lon: 10, lat: 5, name: 'MRO', color: 'red' };
  test('a label that moves changes the key, even with the same name and count', () => {
    expect(labelsKey([{ ...label, lon: 11 }])).not.toBe(labelsKey([label]));
    expect(labelsKey([label, { ...label, lat: 6 }])).not.toBe(labelsKey([label, label]));
    expect(labelsKey([{ ...label }])).toBe(labelsKey([label]));
  });
});

describe('Atlas night shading', () => {
  const now = Date.UTC(2026, 10, 30, 12, 7);
  test('follows the selected time, not the clock', () => {
    const past = new Date(Date.UTC(2026, 5, 21, 0));
    expect(nightCenter(past, now)).toEqual(antisolar(past));
    expect(nightCenter(past, now + 5 * 3600_000)).toEqual(nightCenter(past, now));
  });
  test('live: moves in 10-minute steps, so an idle Atlas does not keep redrawing', () => {
    expect(nightCenter(null, now + 60_000)).toEqual(nightCenter(null, now));
    expect(nightCenter(null, now + 600_000)).not.toEqual(nightCenter(null, now));
  });
});
