import { afterEach, beforeEach, expect, test } from 'vitest';
import { LoadedImage } from '../../src/imaging/index.ts';
import { CropRect } from '../../src/kit/index.ts';
import { PhotoPainter } from '../../src/ui/viewer/PhotoPainter.ts';

type Colour = readonly [number, number, number];
let canvas: HTMLCanvasElement;
let painter: PhotoPainter;

beforeEach(() => {
  canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [400, 300];
  painter = new PhotoPainter(canvas);
});
afterEach(() => painter.dispose());

/** A photo of [width] × [height] whose pixels are [at]; bytes as the host gives them, or a bitmap as a browser does. */
async function photo(width: number, height: number, at: (x: number, y: number) => Colour, { asBitmap = false, of = [width, height] } = {}) {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes.set([...at(x, y), 255], (y * width + x) * 4);
  const pixels = asBitmap ? await createImageBitmap(new ImageData(new Uint8ClampedArray(bytes), width, height)) : bytes;
  return new LoadedImage({ width, height, fullWidth: of[0], fullHeight: of[1], pixels, release: () => {} });
}

/** The canvas' pixels, read before the browser takes them. */
function read(x: number, y: number, width = 1, height = 1): number[][] {
  const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
  copy.drawImage(canvas, 0, 0);
  const { data } = copy.getImageData(x, y, width, height);
  return Array.from({ length: width * height }, (_, i) => [...data.slice(i * 4, i * 4 + 3)]);
}
const expectNear = (actual: number[], expected: readonly number[], by = 2) =>
  actual.forEach((value, i) => expect(Math.abs(value - expected[i]), `${actual} is not ${expected}`).toBeLessThanOrEqual(by));

const INK = [0x12, 0x12, 0x12];
const [RED, GREEN, BLUE, GREY] = [[200, 30, 30], [30, 180, 40], [40, 50, 210], [128, 128, 128]] as const;
/** Red and green above blue and grey. */
const quarters = (width: number, height: number) => (x: number, y: number) =>
  y < height / 2 ? (x < width / 2 ? RED : GREEN) : x < width / 2 ? BLUE : GREY;

test.each([false, true])('fitted, colours stay as they are and in their places (bitmap: %s)', async (asBitmap) => {
  painter.setPreview(await photo(900, 600, quarters(900, 600), { asBitmap }));
  painter.draw({ x: 50, y: 40, width: 300, height: 200 }, CropRect.full, true);
  expectNear(read(49, 100)[0], INK, 0);
  expectNear(read(50, 40)[0], RED);
  expectNear(read(349, 40)[0], GREEN);
  expectNear(read(50, 239)[0], BLUE);
  expectNear(read(349, 239)[0], GREY);
  expectNear(read(100, 240)[0], INK, 0);
  // Flat areas right up to the edge between them.
  expectNear(read(150, 100)[0], RED);
});

test('fine lines blend to the grey they are in linear light, and the photo’s edge stays bright', async () => {
  painter.setPreview(await photo(800, 600, (x) => (x % 2 === 0 ? [255, 255, 255] : [0, 0, 0])));
  painter.draw({ x: 0, y: 0, width: 200, height: 150 }, CropRect.full, true);
  // Half the light of white is 188 in sRGB, not 128.
  for (const pixel of read(20, 50, 100, 1)) expectNear(pixel, [188, 188, 188], 3);
  painter.setPreview(await photo(800, 600, () => [255, 255, 255]));
  painter.draw({ x: 0, y: 0, width: 200, height: 150 }, CropRect.full, true);
  expectNear(read(0, 0)[0], [255, 255, 255], 0);
  expectNear(read(199, 149)[0], [255, 255, 255], 0);
});

test('an edge is one pixel wide at fit, a little sharper than it was', async () => {
  painter.setPreview(await photo(1200, 900, (x) => (x < 600 ? [60, 60, 60] : [180, 180, 180])));
  painter.draw({ x: 0, y: 0, width: 400, height: 300 }, CropRect.full, true);
  const row = read(190, 150, 20, 1).map(([red]) => red);
  expect(row[9]).toBeLessThan(75);
  expect(row[10]).toBeGreaterThan(165);
  expectNear([row[0], row[19]], [60, 180]);
  expect(Math.min(...row)).toBeLessThan(60);
  expect(Math.max(...row)).toBeGreaterThan(180);
});

test('the crop is all that shows', async () => {
  painter.setPreview(await photo(800, 600, quarters(800, 600)));
  const right = { left: 0.5, top: 0, right: 1, bottom: 1 };
  painter.draw({ x: 100, y: 0, width: 200, height: 300 }, right, true);
  expectNear(read(100, 10)[0], GREEN);
  expectNear(read(299, 290)[0], GREY);
  painter.draw({ x: 100, y: 0, width: 400, height: 600 }, right, false);
  expectNear(read(99, 10)[0], INK, 0);
  expectNear(read(101, 10)[0], GREEN);
});

test('at 1:1 every pixel of a photo larger than a texture is in its place', async () => {
  const [width, height] = [4200, 2100];
  const at = (x: number, y: number): Colour => [x % 251, y % 241, (x >> 8) * 10];
  painter.setPreview(await photo(420, 210, () => GREY, { of: [width, height] }));
  painter.setFull(await photo(width, height, at));
  const shown = (x: number, y: number) => ({ x: -x, y: -y, width, height });
  painter.draw(shown(1900, 1900), CropRect.full, false);
  expectNear(read(10, 10)[0], GREY); // the preview until all of it is there
  let parts = 0;
  while (painter.uploadMore()) parts++;
  expect(parts).toBe(6);
  // Over the corner between four textures, 2046 pixels in.
  painter.draw(shown(1900, 1900), CropRect.full, false);
  for (const [x, y] of [[0, 0], [145, 145], [146, 145], [145, 146], [146, 146], [147, 147], [399, 199]]) {
    expect(read(x, y)[0]).toEqual(at(1900 + x, 1900 + y));
  }
});

test('past 1:1 pixels show as pixels, and an enlarged preview is smooth', async () => {
  const stripes = (x: number): Colour => (x % 2 === 0 ? [255, 255, 255] : [0, 0, 0]);
  painter.setPreview(await photo(100, 75, stripes));
  painter.draw({ x: 0, y: 0, width: 800, height: 600 }, CropRect.full, false);
  expect(read(0, 100, 16, 1).map(([red]) => red)).toEqual([...Array(8).fill(255), ...Array(8).fill(0)]);
  painter.setPreview(await photo(100, 75, stripes, { of: [1000, 750] }));
  painter.draw({ x: 0, y: 0, width: 800, height: 600 }, CropRect.full, false);
  const values = new Set(read(4, 100, 8, 1).map(([red]) => red));
  expect(values.size).toBeGreaterThan(4);
});

test('without a photo there is only the background', async () => {
  painter.setPreview(await photo(10, 10, () => RED));
  painter.setPreview(null);
  painter.draw(null, CropRect.full, true);
  expectNear(read(5, 5)[0], INK, 0);
});

const [CLIPPED, CRUSHED] = [[255, 0, 0], [0, 89, 255]] as const;

test.each([true, false])('clipping shows where a channel is at 255 red, and where all are at 1 blue (fit: %s)', async (isFit) => {
  const [white, almost, black, dark]: Colour[] = [[255, 40, 40], [254, 254, 254], [1, 0, 1], [2, 1, 1]];
  const at = (x: number, y: number) => (y < 300 ? (x < 400 ? white : almost) : x < 400 ? black : dark);
  painter.setPreview(await photo(800, 600, at));
  const frame = { x: 0, y: 0, width: 400, height: 300 };
  painter.draw(frame, CropRect.full, isFit, true);
  expectNear(read(50, 50)[0], CLIPPED);
  expectNear(read(350, 50)[0], almost);
  expectNear(read(50, 250)[0], CRUSHED);
  expectNear(read(350, 250)[0], dark);
  painter.draw(frame, CropRect.full, isFit);
  expectNear(read(50, 50)[0], white);
});

test('a clipped pixel lost in the downscale still shows, and in the full-size photo it is in its place', async () => {
  const at = (x: number, y: number): Colour => (x === 2100 && y === 1002 ? [255, 255, 255] : [100, 100, 100]);
  painter.setPreview(await photo(1600, 1200, (x, y) => (x === 801 && y === 402 ? [255, 255, 255] : [100, 100, 100]), { of: [4000, 3000] }));
  painter.draw({ x: 0, y: 0, width: 400, height: 300 }, CropRect.full, true, true);
  const [[red, green]] = read(200, 100);
  expect(red - green).toBeGreaterThan(8);
  painter.setFull(await photo(4000, 3000, at));
  while (painter.uploadMore());
  painter.draw({ x: -2000, y: -900, width: 4000, height: 3000 }, CropRect.full, false, true);
  expect([read(100, 102)[0], read(99, 102)[0], read(101, 102)[0], read(100, 101)[0]]).toEqual([CLIPPED, ...Array(3).fill([100, 100, 100])]);
});
