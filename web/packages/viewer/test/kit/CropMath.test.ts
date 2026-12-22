import { expect, test } from 'vitest';
import { CropAspect, CropMath, CropRect, type CropHandle } from '../../src/kit/index.ts';

const frame = { width: 6000, height: 4000 };
const small: CropRect = { left: 0.2, top: 0.2, right: 0.4, bottom: 0.4 };
const near = (r: CropRect, [left, top, right, bottom]: number[]) => {
  for (const [a, b] of [[r.left, left], [r.top, top], [r.right, right], [r.bottom, bottom]]) expect(a).toBeCloseTo(b, 9);
};
/** Width / height in pixels. */
const shape = (r: CropRect) => (CropRect.width(r) * frame.width) / (CropRect.height(r) * frame.height);

test('turns with the picture', () => {
  const r = { left: 0.1, top: 0.2, right: 0.5, bottom: 0.6 };
  near(CropMath.rotate(r, 1), [0.4, 0.1, 0.8, 0.5]);
  expect(CropMath.rotate(r, 4)).toEqual(r);
  near(CropMath.rotate(CropMath.rotate(r, 1), -1), [0.1, 0.2, 0.5, 0.6]);
  near(CropMath.mirror(r), [0.5, 0.2, 0.9, 0.6]);
});

test('aspects', () => {
  expect(CropAspect.allCases.map((a) => CropAspect.label(a, false))).toEqual(
    ['Free', 'Original', '1:1', '5:4', '4:3', '3:2', '16:9', '2:1', '2.39:1'],
  );
  expect([CropAspect.label('2:1', true), CropAspect.label('2.39:1', true)]).toEqual(['1:2', '1:2.39']);
  expect(CropAspect.ratio('2:1', frame, true)).toBe(0.5);
  expect(CropAspect.ratio('original', frame, false)).toBe(1.5);
  expect(CropAspect.ratio('original', { width: 4000, height: 6000 }, false)).toBe(1.5);
  expect(CropAspect.ratio('free', frame, false)).toBeNull();
  const scope = CropMath.withAspect(CropRect.full, 2.39, frame);
  expect([scope.left, scope.right]).toEqual([0, 1]);
  expect(shape(scope)).toBeCloseTo(2.39, 5);
  expect(CropMath.withAspect(small, null, frame)).toBe(small);
});

test('an extended canvas is kept, and shown inside the photo', () => {
  const extended = { left: -0.1, top: 0, right: 0.8, bottom: 1.2 };
  expect(CropRect.insideFrame(extended)).toEqual({ left: 0, top: 0, right: 0.8, bottom: 1 });
  const wider = { left: -0.1, top: -0.1, right: 1.1, bottom: 1.1 };
  expect([CropRect.isFull(wider), CropRect.isFull(CropRect.insideFrame(wider))]).toEqual([false, true]);
  expect(CropRect.insideFrame({ left: 1.1, top: 0, right: 1.2, bottom: 1 })).toEqual(CropRect.full);
  // The crop tool left it alone, turned it only, or changed it.
  expect(CropMath.afterTool(CropRect.insideFrame(extended), extended)).toEqual(extended);
  const turned = CropMath.rotate(extended, 1);
  expect(CropMath.afterTool(CropRect.insideFrame(turned), extended, 1)).toEqual(turned);
  const changed = { left: 0.2, top: 0, right: 0.8, bottom: 1 };
  expect(CropMath.afterTool(changed, extended)).toBe(changed);
  expect(CropMath.afterTool(CropRect.full, extended)).toEqual(CropRect.full);
});

test('dragging', () => {
  const square = CropMath.withAspect(CropRect.full, 1, frame);
  expect(shape(square)).toBeCloseTo(1, 6);
  const dragged = CropMath.drag(square, 'bottomRight', { x: -0.1, y: 0.3 }, 1, frame);
  expect(shape(dragged)).toBeCloseTo(1, 6);
  expect(dragged.bottom).toBeLessThanOrEqual(1);
  near(CropMath.drag(small, 'move', { x: 0.9, y: -0.5 }, null, frame), [0.8, 0, 1, 0.2]);
  near(CropMath.drag(CropRect.full, 'left', { x: 0.25, y: 0 }, null, frame), [0.25, 0, 1, 1]);
  // Never smaller than 64 pixels.
  const least = CropMath.drag(small, 'topLeft', { x: 1, y: 1 }, null, frame);
  expect(CropRect.width(least) * frame.width).toBeCloseTo(CropMath.minPixels, 6);
  expect(CropRect.height(least) * frame.height).toBeCloseTo(CropMath.minPixels, 6);
});

test('any drag stays in the frame and keeps its shape', () => {
  const handles: CropHandle[] = ['left', 'top', 'right', 'bottom', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'move'];
  for (const ratio of [2.39, 1, 1 / 1.5]) {
    const start = CropMath.withAspect(small, ratio, frame);
    for (const handle of handles) {
      for (const x of [-2, -0.1, 0, 0.3, 2]) {
        for (const y of [-2, 0, 0.2, 2]) {
          const r = CropMath.drag(start, handle, { x, y }, ratio, frame);
          expect(Math.min(r.left, r.top, 1 - r.right, 1 - r.bottom)).toBeGreaterThanOrEqual(0);
          expect(shape(r)).toBeCloseTo(ratio, 6);
        }
      }
    }
  }
});

test('the handle under the pointer', () => {
  const tolerance = { x: 0.02, y: 0.02 };
  expect(CropMath.handle(CropRect.full, { x: 0.01, y: 0.99 }, tolerance)).toBe('bottomLeft');
  expect(CropMath.handle(CropRect.full, { x: 0.5, y: 0.5 }, tolerance)).toBe('move');
  expect(CropMath.handle(small, { x: 0.41, y: 0.3 }, tolerance)).toBe('right');
  expect(CropMath.handle(small, { x: 0.9, y: 0.9 }, tolerance)).toBeNull();
});
