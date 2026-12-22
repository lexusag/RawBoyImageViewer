import { expect, test } from 'vitest';
import { Point2D, Rect2D, SharedZoom, ZoomMath, type ZoomState } from '../../src/kit/index.ts';

const size = (width: number, height: number) => ({ width, height });
const at = (scale: number, x = 0, y = 0): ZoomState => ({ scale, offset: { x, y } });
// A 6000 × 4000 photo in a 1200 × 800 window at 200%.
const math = new ZoomMath(size(6000, 4000), size(1200, 800), 2);

test('fit and 1:1', () => {
  expect(math.fitScale).toBe(0.2);
  expect(math.oneToOneScale).toBe(0.5);
  expect(math.devicePixelsPerImagePixel(at(0.5))).toBe(1);
});

test('1:1 is one image pixel per device pixel at any display scaling', () => {
  for (const scaling of [0.8, 1, 1.25, 1.5, 1.75]) {
    const scaled = new ZoomMath(size(6000, 4000), size(1200, 800), scaling);
    expect(scaled.devicePixelsPerImagePixel(scaled.toggled(scaled.fit, Point2D.zero))).toBeCloseTo(1, 12);
  }
});

test('small images are not enlarged', () => {
  const small = new ZoomMath(size(400, 300), size(1200, 800), 2);
  expect(small.fitScale).toBe(0.5);
  expect(small.toggled(small.fit, { x: 100, y: 100 })).toEqual(small.fit);
});

test('an image or a view without a size gives usable numbers', () => {
  for (const empty of [new ZoomMath(size(0, 0), size(1200, 800), 2), new ZoomMath(size(6000, 4000), size(0, 0), 2)]) {
    expect(empty.fit).toEqual(at(0.5));
    expect(empty.state(empty.shared(empty.fit)).scale).toBe(0.5);
  }
});

test('zooming keeps the point under the anchor', () => {
  const anchor = { x: 300, y: -200 };
  const zoomed = math.zoomed(math.fit, 0.5, anchor);
  // The image point under the anchor: (anchor - offset) / scale.
  expect((anchor.x - zoomed.offset.x) / zoomed.scale).toBeCloseTo(anchor.x / 0.2, 9);
  expect((anchor.y - zoomed.offset.y) / zoomed.scale).toBeCloseTo(anchor.y / 0.2, 9);
});

test('panning stops at the edges', () => {
  // At 1:1 the image is 3000 × 2000: it can move 900 each way horizontally, 600 vertically.
  expect(math.panned(at(0.5), { x: 5000, y: -5000 }).offset).toEqual({ x: 900, y: -600 });
});

test('fit is always centred', () => {
  expect(math.clamped(at(0.2, 50, 50)).offset).toEqual(Point2D.zero);
});

test('the scale is limited', () => {
  expect(math.clamped(at(0.01)).scale).toBe(0.2);
  expect(math.clamped(at(100)).scale).toBe(4);
});

test('toggling goes back to fit', () => {
  const zoomed = math.toggled(math.fit, { x: 10, y: 10 });
  expect(zoomed.scale).toBe(0.5);
  expect(math.toggled(zoomed, Point2D.zero)).toEqual(math.fit);
});

test('a shared zoom round trips on the same photo', () => {
  const state = math.panned(at(0.5), { x: 300, y: -200 });
  const back = math.state(math.shared(state));
  expect(back.scale).toBeCloseTo(state.scale, 9);
  expect(back.offset.x).toBeCloseTo(state.offset.x, 9);
  expect(back.offset.y).toBeCloseTo(state.offset.y, 9);
});

test('another photo shows the same spot', () => {
  const a = new ZoomMath(size(6000, 4000), size(600, 800), 2);
  const b = new ZoomMath(size(3000, 2000), size(600, 800), 2);
  // A quarter of the way to the right of the centre, three times fit.
  const state = b.state({ factor: 3, centre: { x: 0.25, y: 0 } });
  expect(state.scale).toBeCloseTo(3 * b.fitScale, 9);
  expect(b.shared(state).centre.x).toBeCloseTo(0.25, 9);
  expect(a.state(SharedZoom.fit)).toEqual(a.fit);
});

test('rectangles', () => {
  const r = { x: 10, y: 20, width: 30, height: 40 };
  expect([Rect2D.maxX(r), Rect2D.maxY(r)]).toEqual([40, 60]);
  expect([{ x: 40, y: 60 }, { x: 41, y: 60 }].map((p) => Rect2D.contains(r, p))).toEqual([true, false]);
  expect(Rect2D.expanded(r, -5)).toEqual({ x: 15, y: 25, width: 20, height: 30 });
});
