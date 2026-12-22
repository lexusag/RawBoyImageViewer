import { expect, test } from 'vitest';
import { BottomBand } from '../../src/kit/index.ts';

const area = { x: 0, y: 0, width: 1000, height: 600 };

test('halves of the band', () => {
  expect(BottomBand.height(area)).toBe(72);
  expect(BottomBand.command({ x: 100, y: 590 }, area)).toEqual({ kind: 'previous' });
  expect(BottomBand.command({ x: 900, y: 540 }, area)).toEqual({ kind: 'next' });
  expect(BottomBand.command({ x: 900, y: 520 }, area)).toBeNull();
});

test('the height is limited', () => {
  expect(BottomBand.height({ x: 0, y: 0, width: 400, height: 200 })).toBe(48);
  expect(BottomBand.height({ x: 0, y: 0, width: 4000, height: 3000 })).toBe(160);
});

test('only inside the photo area', () => {
  const narrowed = { x: 300, y: 0, width: 700, height: 600 };
  expect(BottomBand.command({ x: 100, y: 590 }, narrowed)).toBeNull();
  expect(BottomBand.command({ x: 400, y: 590 }, narrowed)).toEqual({ kind: 'previous' });
});
