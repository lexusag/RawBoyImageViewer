import { expect, test } from 'vitest';
import { imageHistogram, LoadedImage } from '../../src/imaging/index.ts';

const [width, height] = [1600, 800];

test.each([false, true])('counts a small copy without blending pixels (bitmap: %s)', async (asBitmap) => {
  const bytes = new Uint8Array(width * height * 4);
  // Lines of white and black: blended, neither would be clipped.
  for (let i = 0; i < width * height; i++) bytes.set([...(i % 2 === 0 ? [255, 255, 255] : [0, 0, 0]), 255], i * 4);
  const pixels = asBitmap ? await createImageBitmap(new ImageData(new Uint8ClampedArray(bytes), width, height)) : bytes;
  const { red, highlights, shadows } = imageHistogram(new LoadedImage({ width, height, fullWidth: width, fullHeight: height, pixels, release() {} }));
  expect(red.reduce((sum, n) => sum + n)).toBe(512 * 256);
  expect(highlights + shadows).toBe(1);
  expect(highlights).toBeGreaterThan(0.3);
  expect(shadows).toBeGreaterThan(0.3);
});
