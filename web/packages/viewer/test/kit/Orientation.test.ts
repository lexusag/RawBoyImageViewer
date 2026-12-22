import { expect, test } from 'vitest';
import { Orientation, Rating, XmpSidecar } from '../../src/kit/index.ts';

const { fromExif, compose, inverse, up, clockwise, anticlockwise } = Orientation;
const all = [1, 2, 3, 4, 5, 6, 7, 8];

test('EXIF round trips', () => {
  expect(all.map((n) => Orientation.exif(fromExif(n)))).toEqual(all);
  expect([0, 9, NaN].map(fromExif)).toEqual([up, up, up]);
  expect(all.filter((n) => Orientation.isQuarterTurned(fromExif(n)))).toEqual([5, 6, 7, 8]);
});

test('four turns are none', () => {
  expect([1, 2, 3, 4].reduce((o) => compose(o, clockwise), up)).toEqual(up);
  expect(compose(fromExif(6), anticlockwise)).toEqual(up);
  expect(Orientation.exif(compose(up, clockwise))).toBe(6);
  expect(Orientation.exif(compose(up, anticlockwise))).toBe(8);
});

test('the inverse undoes', () => {
  for (const o of all.map(fromExif)) {
    expect(compose(o, inverse(o))).toEqual(up);
    expect(compose(inverse(o), o)).toEqual(up);
  }
});

test('turning a mirrored photo', () => {
  // Mirrored, then a quarter turn clockwise: EXIF 7 (transverse).
  expect(Orientation.exif(compose(fromExif(2), clockwise))).toBe(7);
});

test('what a sidecar adds to the file', () => {
  // A sidecar saying "turned clockwise" on a photo whose file is already turned (6): up turns it back.
  expect(Orientation.delta(1, 6)).toEqual(Orientation.of(false, 1));
  expect(Orientation.delta(6, 6)).toEqual(up);
  expect(Orientation.delta(6, 1)).toEqual(Orientation.of(false, 3));
  expect(Orientation.delta(1, 2)).toEqual(Orientation.of(true, 0));
  expect(Orientation.delta(8, 3)).toEqual(Orientation.of(false, 3));
});

test('orientation in a sidecar', () => {
  const text = XmpSidecar.writeOrientation(null, 6);
  expect(XmpSidecar.readOrientation(text)).toBe(6);
  expect(text).toContain('xmlns:tiff="http://ns.adobe.com/tiff/1.0/"');
  const both = XmpSidecar.write(text, { ...Rating.none, stars: 2 });
  expect(XmpSidecar.readOrientation(both)).toBe(6);
  expect(XmpSidecar.read(both)).toEqual({ stars: 2, flag: null });
  expect(XmpSidecar.readOrientation(XmpSidecar.writeOrientation(both, null))).toBeNull();
  expect(XmpSidecar.readOrientation('<rdf:Description tiff:Orientation="9"/>')).toBeNull();
});
