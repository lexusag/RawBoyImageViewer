import { expect, test } from 'vitest';
import { ClipWarning, Histogram } from '../../src/kit/index.ts';

/** Four RGBX pixels: white (clipped), black (crushed), mid grey, pure red (a channel at 255: clipped). */
const four = {
  data: new Uint8Array([255, 255, 255, 0, 0, 1, 0, 0, 128, 128, 128, 0, 255, 0, 0, 0]),
  width: 4,
  height: 1,
};

test('bins and clipping', () => {
  const h = Histogram.of(four);
  expect(h.red[63]).toBe(2);
  expect(h.red[32]).toBe(1);
  expect(h.red[0]).toBe(1);
  expect(h.highlights).toBe(0.5);
  expect(h.shadows).toBe(0.25);
  expect(h.peak).toBe(1);
});

test('the offsets say where the colours are', () => {
  // The same red pixel stored BGRA.
  const h = Histogram.of({ data: new Uint8Array([0, 0, 255, 255]), width: 1, height: 1, offsets: [2, 1, 0] });
  expect(h.red[63]).toBe(1);
  expect(h.blue[0]).toBe(1);
});

test('the overlay paints only clipped pixels', () => {
  const out = [...ClipWarning.overlay(four)!];
  expect(out.slice(0, 4)).toEqual([255, 0, 0, 255]);
  expect(out.slice(4, 8)).toEqual([0, 89, 255, 255]);
  expect(out.slice(8, 12)).toEqual([0, 0, 0, 0]);
});

test('percentages', () => {
  expect(Histogram.percent(0.123)).toBe('12%');
  expect(Histogram.percent(0.004)).toBe('0.4%');
  expect(Histogram.percent(0.0004)).toBe('<0.1%');
});

// Not in the Swift tests.

test('whole percentages below 10% keep their decimal, as in the Mac app', () => {
  expect(Histogram.percent(0.05)).toBe('5.0%');
  expect(Histogram.percent(0)).toBe('0.0%');
});

test('gaps between the rows are skipped', () => {
  // Two rows of one RGB pixel, each with 5 bytes that aren't pixels.
  const data = new Uint8Array([255, 0, 0, 9, 9, 9, 9, 9, 100, 100, 100, 9, 9, 9, 9, 9]);
  const padded = { data, width: 1, height: 2, bytesPerRow: 8, bytesPerPixel: 3 };
  const h = Histogram.of(padded);
  expect([h.red[63], h.red[25], h.highlights]).toEqual([1, 1, 0.5]);
  expect([...ClipWarning.overlay(padded)!]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
});

test('no overlay when nothing clips, no levels without pixels', () => {
  expect(ClipWarning.overlay({ data: new Uint8Array([2, 2, 254, 0]), width: 1, height: 1 })).toBeNull();
  expect(Histogram.of({ data: new Uint8Array(), width: 0, height: 0 })).toMatchObject({ highlights: 0, shadows: 0, peak: 1 });
});
