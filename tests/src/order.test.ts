import { describe, expect, test } from 'vitest';
import { applyVisibleOrder, mergeOrder, nudge } from '../../src/order';

describe('layer draw order', () => {
  test('no saved order means the default', () => {
    expect(mergeOrder(undefined, ['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });
  test('a saved order wins; new layers go in at their default place', () => {
    // User put c at the bottom; d is new and sits just above b by default.
    expect(mergeOrder(['c', 'a', 'b'], ['a', 'b', 'd', 'c'])).toEqual(['c', 'a', 'b', 'd']);
    // A new first layer goes to the bottom.
    expect(mergeOrder(['b', 'a'], ['z', 'a', 'b'])).toEqual(['z', 'b', 'a']);
  });
  test('removed and duplicate ids are dropped', () => {
    expect(mergeOrder(['gone', 'b', 'b', 'a'], ['a', 'b'])).toEqual(['b', 'a']);
  });
  test('reordering the visible layers keeps hidden ones in place', () => {
    // Bottom → top: a (hidden), b, c (hidden), d. The legend (top → bottom) swaps d and b.
    expect(applyVisibleOrder(['a', 'b', 'c', 'd'], ['b', 'd'])).toEqual(['a', 'd', 'c', 'b']);
    // Unchanged sequence is a no-op.
    expect(applyVisibleOrder(['a', 'b', 'c', 'd'], ['d', 'b'])).toEqual(['a', 'b', 'c', 'd']);
  });
  test('nudging moves one step and stops at the ends', () => {
    expect(nudge(['x', 'y', 'z'], 'z', 1)).toEqual(['x', 'z', 'y']);
    expect(nudge(['x', 'y', 'z'], 'x', -1)).toEqual(['y', 'x', 'z']);
    expect(nudge(['x', 'y', 'z'], 'x', 1)).toEqual(['x', 'y', 'z']);
    expect(nudge(['x', 'y', 'z'], 'z', -1)).toEqual(['x', 'y', 'z']);
  });
});
