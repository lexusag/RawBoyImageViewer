import { expect, test } from 'vitest';
import { FlagFilter, Rating } from '../../src/kit/index.ts';

const r = (stars: number, flag: Rating['flag'] = null): Rating => ({ stars, flag });

test('stars set or clear together, and take a reject back', () => {
  expect(Rating.withStars([r(3), r(1, 'reject')], 3)).toEqual([r(3), r(3)]);
  expect(Rating.withStars([r(3), r(3, 'pick')], 3)).toEqual([r(0), r(0, 'pick')]);
});

test('flags set or clear together', () => {
  expect(Rating.withFlag([r(0, 'pick'), r(0)], 'pick')).toEqual([r(0, 'pick'), r(0, 'pick')]);
  expect(Rating.withFlag([r(0, 'pick')], 'pick')).toEqual([r(0)]);
  expect(Rating.withFlag([r(2, 'pick')], 'reject')).toEqual([r(2, 'reject')]);
});

test('what counts as rated', () => {
  expect([Rating.none, r(1), r(0, 'pick')].map(Rating.isRated)).toEqual([false, true, true]);
});

test('filters by flag and stars', () => {
  const all = [r(0), r(4), r(2, 'pick'), r(5, 'pick'), r(0, 'reject')];
  const shown = (filter: FlagFilter, minStars: number) => all.filter((x) => FlagFilter.passes(filter, x, minStars)).length;
  expect(FlagFilter.allCases.map((f) => shown(f, 0))).toEqual([5, 2, 2, 1]);
  expect(FlagFilter.allCases.map((f) => shown(f, 3))).toEqual([2, 1, 1, 0]);
  expect(FlagFilter.counts(all)).toEqual({ all: 5, picks: 2, unflagged: 2, rejects: 1 });
  expect(FlagFilter.counts([]).picks).toBe(0);
});
