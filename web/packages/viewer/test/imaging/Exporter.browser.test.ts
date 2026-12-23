import { expect, test } from 'vitest';
import { MemoryFileHost } from '../../src/host/index.ts';
import { BrowserPictures, collageJpeg, Exporter, ExportOptions, PhotoMetadata } from '../../src/imaging/index.ts';
import { CollageLayout, FileSource, photoIfds } from '../../src/kit/index.ts';
import { cat, le16, le32, text, tiff, type Bytes } from '../kit/files.ts';

const FOLDER = 'C:\\P';
const { defaults } = ExportOptions;

/** Camera, exposure time and place, as a camera writes them. */
const exifOf = (orientation: number): Bytes => {
  const data = tiff(
    [[[0x0110, 2, [-1, 0, 0, 0, 0, 0]], [0x0112, 3, [orientation]], [0x8769, 4, [-1000]], [0x8825, 4, [-1001]]].map(([tag, type, values]) => (
      [tag, type, values] as [number, number, number[]]))],
    [text('RB100\0'), cat(le32(1), le32(250))],
    [[[0x829a, 5, [-2]], [0x8827, 3, [400]]], [[1, 2, [0x4e]]]],
  );
  const segment = cat(text('Exif'), [0, 0], data);
  return cat([0xff, 0xe1], le16(segment.length + 2).reverse(), segment);
};

/** A JPEG [width] × [height], its left half red and its right half blue, with [exif] in it. */
async function photo(width: number, height: number, exif: Bytes = new Uint8Array(0)): Promise<Bytes> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#c00000';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#0000c0';
  context.fillRect(width / 2, 0, width / 2, height);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  return cat(jpeg.subarray(0, 2), exif, jpeg.subarray(2));
}

async function hostsWith(name: string, bytes: Bytes) {
  const files = new MemoryFileHost({ windows: true });
  await files.mkdir(FOLDER);
  await files.writeFileAtomic(`${FOLDER}\\${name}`, bytes);
  return { files, pictures: new BrowserPictures(files) };
}

/** The size of [bytes] as a picture, and the colour at a place in it, both in fractions. */
async function look(bytes: Bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  const at = (x: number, y: number) => {
    const [r, , b] = context.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1).data;
    return r > 150 && b < 60 ? 'red' : b > 150 && r < 60 ? 'blue' : `${r},${b}`;
  };
  return { size: [image.width, image.height], at };
}

test('makes a smaller, upright JPEG that keeps the camera, the exposure and the place', async () => {
  const hosts = await hostsWith('a.jpg', await photo(600, 400, exifOf(6)));
  const path = await Exporter.export(hosts, { path: `${FOLDER}\\a.jpg`, destination: `${FOLDER}\\Web` }, { ...defaults, longEdge: 300, nameSuffix: '_web' });
  expect(path).toBe(`${FOLDER}\\Web\\a_web.jpg`);
  const bytes = await hosts.files.readFile(path);
  const { size, at } = await look(bytes);
  expect(size).toEqual([200, 300]);
  // Turned clockwise, the left half is on top.
  expect([at(0.5, 0.2), at(0.5, 0.8)]).toEqual(['red', 'blue']);
  const source = new FileSource(bytes.length, async (from, length) => bytes.slice(from, from + length));
  expect(await PhotoMetadata.read(source, false)).toMatchObject({ camera: expect.stringContaining('RB100'), iso: expect.stringContaining('400') });
  const { ifd0, gps } = await photoIfds(source);
  expect(ifd0!.tags.has(0x0112)).toBe(true);
  expect(await gps()).not.toBeNull();
});

test('leaves the place out when asked to', async () => {
  const hosts = await hostsWith('a.jpg', await photo(60, 40, exifOf(1)));
  const path = await Exporter.export(hosts, { path: `${FOLDER}\\a.jpg`, destination: FOLDER }, { ...defaults, removeLocation: true });
  const bytes = await hosts.files.readFile(path);
  const { gps, exif } = await photoIfds(new FileSource(bytes.length, async (from, length) => bytes.slice(from, from + length)));
  expect(await gps()).toBeNull();
  expect(exif!.tags.has(0x829a)).toBe(true);
});

test('cuts the photo’s crop, and an aspect out of it', async () => {
  const hosts = await hostsWith('a.jpg', await photo(600, 400));
  const item = { path: `${FOLDER}\\a.jpg`, destination: FOLDER, crop: { left: 0.5, top: 0, right: 1, bottom: 1 } };
  const cropped = await look(await hosts.files.readFile(await Exporter.export(hosts, item, defaults)));
  expect(cropped.size).toEqual([300, 400]);
  expect([cropped.at(0.05, 0.5), cropped.at(0.95, 0.5)]).toEqual(['blue', 'blue']);
  const story = await look(await hosts.files.readFile(await Exporter.export(hosts, item, { ...defaults, crop: '1:1', longEdge: 100 })));
  expect(story.size).toEqual([100, 100]);
});

test('never replaces a file unless told to, and then keeps the old one in the Recycle Bin', async () => {
  const original = await photo(60, 40);
  const hosts = await hostsWith('a.jpg', original);
  const { files } = hosts;
  const item = { path: `${FOLDER}\\a.jpg`, destination: FOLDER };
  expect(await Exporter.export(hosts, item, { ...defaults, replaceExisting: true })).toBe(`${FOLDER}\\a-1.jpg`);
  expect(await Exporter.export(hosts, item, defaults)).toBe(`${FOLDER}\\a-2.jpg`);
  expect(await files.readFile(item.path)).toEqual(original);
  const recycled: string[] = [];
  const recycle = files.recycle.bind(files);
  files.recycle = (paths) => (recycled.push(...paths), recycle(paths));
  expect(await Exporter.export(hosts, item, { ...defaults, longEdge: 30, replaceOriginals: true })).toBe(item.path);
  expect(recycled).toEqual([item.path]);
  expect((await look(await files.readFile(item.path))).size).toEqual([30, 20]);
});

test('an old file comes back when the new one can’t be written', async () => {
  const original = await photo(60, 40);
  const hosts = await hostsWith('a.jpg', original);
  hosts.files.writeFileAtomic = () => Promise.reject(new Error('The disk is full'));
  const item = { path: `${FOLDER}\\a.jpg`, destination: FOLDER };
  await expect(Exporter.export(hosts, item, { ...defaults, replaceOriginals: true })).rejects.toThrow('full');
  expect(await hosts.files.readFile(item.path)).toEqual(original);
});

test('a collage has its size, its colour in the gaps and each photo in its frame', async () => {
  const image = await createImageBitmap(new Blob([await photo(600, 400)]));
  const layout = {
    ...CollageLayout.arranged({ ids: ['a', 'b'], aspects: [1.5, 1.5], canvas: { width: 400, height: 600 }, gap: 40 }), background: '#c00000',
  };
  const { size, at } = await look(await collageJpeg(layout, new Map([['a', image], ['b', image]]), 0.95));
  expect(size).toEqual([400, 600]);
  expect([at(0.75, 0.25), at(0.25, 0.25), at(0.75, 0.5), at(0.75, 0.75)]).toEqual(['blue', 'red', 'red', 'blue']);
});
