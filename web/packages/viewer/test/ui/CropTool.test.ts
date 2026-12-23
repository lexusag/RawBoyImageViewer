import { expect, test } from 'vitest';
import { CropMath, CropRect } from '../../src/kit/index.ts';
import { CropTool } from '../../src/ui/viewer/CropTool.ts';

const pixels = ({ crop, frame }: CropTool) => (CropRect.width(crop) * frame.width) / (CropRect.height(crop) * frame.height);

// The Mac app's `CropTurnTests`.

test('turning swaps the frame, and the crop turns with the photo', () => {
  const tool = new CropTool(CropRect.full, { width: 6000, height: 4000 });
  expect([tool.aspect, tool.portrait]).toEqual(['original', false]);
  tool.setAspect('3:2');
  tool.crop = { left: 0.1, top: 0.2, right: 0.55, bottom: 0.65 };
  const before = tool.crop;
  const turns: boolean[] = [];
  tool.onTurn = (clockwise) => turns.push(clockwise);

  tool.turn(true);
  expect([tool.frame, tool.crop, tool.portrait]).toEqual([{ width: 4000, height: 6000 }, CropMath.rotate(before, 1), true]);
  // Still 3:2, now upright: the same part of the photo.
  expect(pixels(tool)).toBeCloseTo(2 / 3, 9);

  tool.turn(false);
  expect([turns, tool.frame, tool.portrait]).toEqual([[true, false], { width: 6000, height: 4000 }, false]);
  expect(tool.crop.left).toBeCloseTo(before.left, 12);
  expect(tool.crop.bottom).toBeCloseTo(before.bottom, 12);
});

test('turning a free crop keeps it free', () => {
  const tool = new CropTool({ left: 0, top: 0, right: 0.5, bottom: 1 }, { width: 300, height: 200 });
  tool.turn(false);
  // The left half, turned anticlockwise, is the bottom half.
  expect([tool.aspect, tool.crop]).toEqual(['free', { left: 0, top: 0.5, right: 1, bottom: 1 }]);
});

test('a shape and its direction change the crop, Reset takes it all back', () => {
  const tool = new CropTool(CropRect.full, { width: 6000, height: 4000 });
  tool.setAspect('16:9');
  expect(pixels(tool)).toBeCloseTo(16 / 9, 6);
  tool.setPortrait(true);
  expect(pixels(tool)).toBeCloseTo(9 / 16, 6);
  tool.setAspect('free');
  tool.drag({ left: 0.2, top: 0.2, right: 0.8, bottom: 0.8 }, 'right', { x: 0.1, y: 0.3 });
  expect(tool.crop.right).toBeCloseTo(0.9);
  expect(tool.crop.bottom).toBeCloseTo(0.8);
  tool.reset();
  expect([tool.aspect, tool.crop]).toEqual(['original', CropRect.full]);
});
