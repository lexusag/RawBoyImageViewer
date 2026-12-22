import { expect, test } from 'vitest';
import { PrefetchPlan } from '../../src/kit/index.ts';

test('forward loads ahead first', () => {
  expect(PrefetchPlan.order({ current: 5, count: 72, forward: true })).toEqual([6, 7, 8, 4]);
});

test('backward loads behind first', () => {
  expect(PrefetchPlan.order({ current: 5, count: 72, forward: false })).toEqual([4, 3, 2, 6]);
});

test('stays in range', () => {
  expect(PrefetchPlan.order({ current: 70, count: 72, forward: true })).toEqual([71, 69]);
  expect(PrefetchPlan.order({ current: 0, count: 1, forward: true })).toEqual([]);
  expect(PrefetchPlan.order({ current: 5, count: 72, forward: true, ahead: 0, behind: 2 })).toEqual([4, 3]);
});
