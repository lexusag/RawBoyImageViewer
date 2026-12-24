import { expect, test } from 'vitest';
import { FileSource, rawSize } from '../../src/kit/index.ts';
import { be32, cat, jpeg, le32, text, tiff, type Bytes, type Entry } from './files.ts';

const sizeIn = (bytes: Bytes) => rawSize(new FileSource(bytes.length, async (start, length) => bytes.slice(start, start + length)));
const size = (width: number, height: number): Entry[] => [[256, 4, [width]], [257, 4, [height]]];

/** A RAF with these [tags] beside its JPEG. */
function raf(tags: number[][]): Bytes {
  const start = cat(text('FUJIFILMCCD-RAW 0201'), new Uint8Array(64));
  const picture = jpeg(4416, 2944);
  const at = start.length + 24;
  return cat(start, be32(at), be32(picture.length), be32(at + picture.length), new Uint8Array(12), picture, be32(tags.length), ...tags);
}
const rafSize = (tag: number, width: number, height: number) => [tag >> 8, tag & 255, 0, 4, height >> 8, height & 255, width >> 8, width & 255];

test('a RAF gives its size without the borders of the sensor', async () => {
  const other = [0x01, 0x10, 0, 2, 21, 12];
  expect(await sizeIn(raf([rafSize(0x100, 7872, 5196), other, rafSize(0x111, 7728, 5152)]))).toEqual({ width: 7728, height: 5152 });
  expect(await sizeIn(raf([other]))).toBeNull();
});

test('a DNG gives the size of its sensor data, not of the previews beside it', async () => {
  const preview: Entry[] = [...size(1024, 683), [262, 3, [6]]];
  const raw: Entry[] = [...size(6016, 4016), [262, 3, [32803]]];
  // Two SubIFDs: the list of where they are is a blob, which has to know their places.
  const withSubIfds = (subs: Entry[][], blobs: Bytes[] = []) => {
    const build = (offsets: number[]) => tiff([[...preview, [330, 4, [-1, 0]]]], [cat(...offsets.map(le32)), ...blobs], subs);
    const first = 8 + 2 + 4 * 12 + 4;
    return build([first, first + 2 + subs[0].length * 12 + 4]);
  };
  expect(await sizeIn(withSubIfds([preview, raw]))).toEqual({ width: 6016, height: 4016 });
  // What is left after the default crop is what programs show.
  const cropped: Entry[] = [...raw, [50720, 4, [-2, 0]]];
  expect(await sizeIn(withSubIfds([preview, cropped], [cat(le32(6000), le32(4000))]))).toEqual({ width: 6000, height: 4000 });
  // Linear Raw in the first IFD.
  expect(await sizeIn(tiff([[...size(4032, 3024), [262, 3, [34892]]]], []))).toEqual({ width: 4032, height: 3024 });
});

test('other raws have it from their EXIF, or not at all', async () => {
  const exif: Entry[] = [[0xa002, 4, [6000]], [0xa003, 4, [4000]]];
  expect(await sizeIn(tiff([[...size(160, 120), [0x8769, 4, [-1000]]]], [], [exif]))).toEqual({ width: 6000, height: 4000 });
  expect(await sizeIn(tiff([size(160, 120)], []))).toBeNull();
  expect(await sizeIn(text('not a photo, only some text'))).toBeNull();
});
