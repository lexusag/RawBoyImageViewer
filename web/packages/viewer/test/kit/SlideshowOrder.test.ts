import { expect, test } from 'vitest';
import { SlideshowOrder } from '../../src/kit/index.ts';

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Repeatable numbers from 0 up to 1. */
function seeded(state: number): () => number {
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

test('in order it runs from the start to the end', () => {
  const sequence = (count: number, start: number) => SlideshowOrder.sequence({ count, start, random: false });
  expect(sequence(5, 2)).toEqual([2, 3, 4]);
  expect(sequence(5, 0)).toEqual([0, 1, 2, 3, 4]);
  expect(sequence(5, 4)).toEqual([4]);
  expect(sequence(0, 0)).toEqual([]);
});

test('random starts at the current photo and visits every photo once', () => {
  const order = SlideshowOrder.sequence({ count: 10, start: 7, random: true, using: seeded(42) });
  expect(order[0]).toBe(7);
  expect([...order].sort((a, b) => a - b)).toEqual(upTo(10));
  expect(order).not.toEqual([7, 0, 1, 2, 3, 4, 5, 6, 8, 9]);
});

test('clamps the start and handles a single photo', () => {
  const using = seeded(1);
  expect(SlideshowOrder.sequence({ count: 3, start: 99, random: false })).toEqual([2]);
  expect(SlideshowOrder.sequence({ count: 3, start: -5, random: false })).toEqual([0, 1, 2]);
  expect(SlideshowOrder.sequence({ count: 1, start: 0, random: true, using })).toEqual([0]);
  expect(SlideshowOrder.sequence({ count: 0, start: 0, random: true, using })).toEqual([]);
});

test('clamps the seconds', () => {
  const { clampedSeconds, defaultSeconds, maxSeconds } = SlideshowOrder;
  expect(clampedSeconds(0)).toBe(defaultSeconds);
  expect(clampedSeconds(-3)).toBe(defaultSeconds);
  expect(clampedSeconds(NaN)).toBe(defaultSeconds);
  expect(clampedSeconds(Infinity)).toBe(defaultSeconds);
  expect(clampedSeconds(1)).toBe(1);
  expect(clampedSeconds(5.4)).toBe(5);
  expect(clampedSeconds(30)).toBe(30);
  expect(clampedSeconds(99)).toBe(maxSeconds);
});

// Not in the Swift tests.
test('random gives every order about as often', () => {
  const using = seeded(7);
  const seen = new Map<string, number>();
  for (let i = 0; i < 6000; i++) {
    const order = SlideshowOrder.sequence({ count: 4, start: 1, random: true, using }).join();
    seen.set(order, (seen.get(order) ?? 0) + 1);
  }
  expect(seen.size).toBe(6);
  for (const times of seen.values()) expect(Math.abs(times - 1000)).toBeLessThan(150);
});
