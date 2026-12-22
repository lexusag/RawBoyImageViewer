import { expect, test } from 'vitest';
import { CollageCanvas, CollageHandle, CollageItem, CollageLayout, Rect2D } from '../../src/kit/index.ts';

const square = CollageCanvas.of(1000, 1000);
const rect = (x: number, y: number, width: number, height: number): Rect2D => ({ x, y, width, height });
const layout = (frames: Record<string, Rect2D>, gap?: number) => CollageLayout.make({
  canvas: square,
  items: Object.entries(frames).map(([id, frame]) => CollageItem.of(id, frame)),
  ...(gap === undefined ? {} : { gap }),
});
const frames = (l: CollageLayout) => l.items.map((i) => i.frame);

test('canvas sizes are clamped', () => {
  expect(CollageCanvas.of(10, 99999)).toEqual({ width: CollageCanvas.minSide, height: CollageCanvas.maxSide });
  expect(CollageCanvas.presetName(CollageCanvas.presets[0]!.canvas)).toBe('Square 1:1');
  expect(CollageCanvas.presetName(CollageCanvas.of(1234, 999))).toBeNull();
});

test('arranges landscape photos in rows', () => {
  const l = CollageLayout.arranged({ ids: ['a', 'b'], aspects: [1.5, 1.5], canvas: square });
  // Two landscape photos on a square: stacked (1000 x 500 cells), not side by side (500 x 1000).
  expect(frames(l)).toEqual([rect(0, 0, 1000, 500), rect(0, 500, 1000, 500)]);
});

test('arranges narrow photos in columns', () => {
  const l = CollageLayout.arranged({ ids: ['a', 'b', 'c'], aspects: [0.4, 0.4, 0.4], canvas: square });
  expect(l.items).toHaveLength(3);
  for (const frame of frames(l)) {
    expect(frame.height).toBe(1000);
    expect(frame.width).toBeCloseTo(1000 / 3, 9);
  }
});

test('odd counts fill the canvas', () => {
  const l = CollageLayout.arranged({ ids: ['a', 'b', 'c', 'd', 'e'], aspects: [1, 1, 1, 1, 1], canvas: square });
  expect(frames(l).reduce((area, f) => area + f.width * f.height, 0)).toBeCloseTo(1_000_000, 6);
});

test('the gap shrinks each photo', () => {
  const l = layout({ a: rect(0, 0, 500, 500) }, 20);
  expect(CollageLayout.drawnFrame(l, l.items[0]!.frame)).toEqual(rect(10, 10, 480, 480));
});

test('another canvas keeps the relative place', () => {
  const l = CollageLayout.retarget(layout({ a: rect(100, 200, 500, 400) }), CollageCanvas.of(2000, 500));
  expect(l.canvas).toEqual({ width: 2000, height: 500 });
  expect(frames(l)).toEqual([rect(200, 100, 1000, 200)]);
});

test('a press hits handles first, then the topmost photo', () => {
  const l = layout({ a: rect(0, 0, 600, 600), b: rect(400, 400, 500, 500) });
  const hit = (on: CollageLayout, x: number, y: number, selected: string | null) =>
    CollageLayout.hit(on, { x, y }, { selected, handleRadius: 10 });
  expect(hit(l, 500, 500, null)).toEqual({ kind: 'body', id: 'b' });
  expect(hit(l, 100, 100, null)).toEqual({ kind: 'body', id: 'a' });
  expect(hit(l, 600, 600, 'a')).toEqual({ kind: 'handle', id: 'a', handle: 'bottomRight' });
  expect(hit(l, 990, 990, 'a')).toBeNull();
  expect(hit(CollageLayout.bringToFront(l, 'a'), 500, 500, null)).toEqual({ kind: 'body', id: 'a' });
});

test('a move stays inside and snaps', () => {
  const a = rect(100, 100, 300, 300);
  const l = layout({ a, b: rect(600, 600, 200, 200) });
  const moved = (dx: number, dy: number) => CollageLayout.moved(l, a, { dx, dy, excluding: 'a' });
  expect(moved(-500, 2000)).toEqual(rect(0, 700, 300, 300));
  // Left edge 5 px short of b's left edge: snaps onto it.
  expect(moved(495, 0).x).toBe(600);
  // Far from every line: unchanged.
  expect(moved(50, 50)).toEqual(rect(150, 150, 300, 300));
});

test('a resize keeps the opposite edge and a minimum', () => {
  const a = rect(100, 100, 300, 300);
  const l = layout({ a });
  const resized = (handle: CollageHandle, dx: number, dy: number) =>
    CollageLayout.resized(l, a, { handle, dx, dy, excluding: 'a' });
  expect(resized('bottomRight', 150, 70)).toEqual(rect(100, 100, 450, 370));
  expect(resized('topLeft', 900, 900)).toEqual(rect(340, 340, CollageLayout.minFrame, CollageLayout.minFrame));
  expect(Rect2D.maxX(resized('right', 5000, 0))).toBe(1000);
});

const frame = rect(0, 0, 100, 100);
const wide = { width: 200, height: 100 };

test('a photo covers its frame', () => {
  expect(CollageLayout.coverRect({ width: 400, height: 200 }, frame)).toEqual(rect(-50, 0, 200, 100));
  expect(CollageLayout.coverRect({ width: 100, height: 300 }, frame)).toEqual(rect(0, -100, 100, 300));
});

test('the focus picks the part shown', () => {
  expect(CollageLayout.coverRect(wide, frame).x).toBe(-50);
  expect(CollageLayout.coverRect(wide, frame, { x: 0, y: 0.5 }).x).toBeCloseTo(0);
  expect(CollageLayout.coverRect(wide, frame, { x: 1, y: 0.5 }).x).toBe(-100);
});

test('panning follows the pointer and stops at the edges', () => {
  const panned = (dx: number, dy: number) => CollageLayout.panned(CollageItem.centred, { image: wide, frame, dx, dy });
  // The picture dragged 25 px right: its left edge moves from -50 to -25, so the focus goes 0.5 -> 0.25.
  expect(panned(25, 40)).toEqual({ x: 0.25, y: 0.5 });
  expect(panned(500, 0).x).toBe(0);
  expect(panned(-500, 0).x).toBe(1);
});

// Not in the Swift tests.

test('the handles sit on the corners and the middles of the edges', () => {
  const at = Object.fromEntries(CollageHandle.allCases.map((h) => {
    const p = CollageHandle.point(h, rect(10, 20, 100, 40));
    return [h, [p.x, p.y]];
  }));
  expect(at).toEqual({
    topLeft: [10, 20], top: [60, 20], topRight: [110, 20], right: [110, 40],
    bottomRight: [110, 60], bottom: [60, 60], bottomLeft: [10, 60], left: [10, 40],
  });
});

test('changing a layout leaves the one it was made from alone', () => {
  const l = layout({ a: rect(0, 0, 100, 100), b: rect(0, 0, 100, 100) });
  const before = structuredClone(l);
  CollageLayout.arrange(l, [1, 1]);
  CollageLayout.retarget(l, CollageCanvas.of(500, 500));
  expect(CollageLayout.remove(l, 'a').items.map((i) => i.id)).toEqual(['b']);
  expect(CollageLayout.bringToFront(l, 'a').items.map((i) => i.id)).toEqual(['b', 'a']);
  expect(l).toEqual(before);
});
