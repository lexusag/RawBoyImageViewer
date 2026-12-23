import { expect, test } from 'vitest';
import { Exporter, ExportOptions } from '../../src/imaging/index.ts';
import { CropRect } from '../../src/kit/index.ts';

test('the suffix loses what can’t be in a name', () => {
  expect(ExportOptions.suffix('_web')).toBe('_web');
  expect(ExportOptions.suffix('a/b:c\\d\ne')).toBe('abcde');
});

test('settings saved without the newer ones still count', () => {
  const { nameSuffix: _, replaceOriginals: __, ...old } = { ...ExportOptions.defaults, longEdge: 2000 };
  expect(ExportOptions.from(old)).toEqual({ ...ExportOptions.defaults, longEdge: 2000 });
  expect(ExportOptions.from(null)).toEqual(ExportOptions.defaults);
  expect(ExportOptions.from({ longEdge: 'x', quality: 7, crop: '2:9' })).toEqual({ ...ExportOptions.defaults, quality: 1 });
});

test('a typed long edge is whole pixels in range', () => {
  expect([' 2560 ', '64', '20000'].map(ExportOptions.parseLongEdge)).toEqual([2560, 64, 20000]);
  expect(['', '63', '20001', '2.5', '-90', '1e3'].map(ExportOptions.parseLongEdge)).toEqual([null, null, null, null, null, null]);
});

test('an aspect is cut from the middle of the crop', () => {
  const size = { width: 6000, height: 4000 };
  expect(Exporter.effectiveCrop(CropRect.full, null, size)).toEqual(CropRect.full);
  const square = Exporter.effectiveCrop(CropRect.full, '1:1', size);
  expect(square.left).toBeCloseTo(1 / 6);
  expect(square.right).toBeCloseTo(5 / 6);
  expect([square.top, square.bottom]).toEqual([0, 1]);
  expect(Exporter.exactSize(1440, 3 / 4)).toEqual({ width: 1440, height: 1920 });
  expect(Exporter.exactSize(1440, 1.91)).toEqual({ width: 2750, height: 1440 });
});
