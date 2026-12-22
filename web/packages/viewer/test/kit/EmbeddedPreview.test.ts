import { expect, test } from 'vitest';
import { BytesSource, EmbeddedPreviews } from '../../src/kit/index.ts';
import { be32, box, CANON, CANON_PREVIEW, cat, exifApp1, jpeg, text, tiff, type Bytes } from './files.ts';

/** The preview found in [file]: its size and its bytes as shown. */
async function preview(file: Bytes) {
  const source = new BytesSource(file);
  const found = await EmbeddedPreviews.find(source);
  return found && { size: [found.width, found.height], jpeg: await EmbeddedPreviews.jpeg(found, source) };
}

test('picks the largest real JPEG and skips lossless sensor data', async () => {
  const thumb = jpeg(160, 120);
  const large = jpeg(6000, 4000);
  const sensor = jpeg(8000, 5000, { sof: 0xc3 });
  const file = tiff([
    [[259, 3, [6]], [273, 4, [-1]], [274, 3, [1]], [279, 4, [large.length]]],
    [[513, 4, [-2]], [514, 4, [thumb.length]]],
    [[259, 3, [7]], [273, 4, [-3]], [279, 4, [sensor.length]]],
  ], [large, thumb, sensor]);
  expect(await preview(file)).toEqual({ size: [6000, 4000], jpeg: large });
});

test("follows SubIFDs and adds the raw's orientation", async () => {
  const large = jpeg(3000, 2000);
  const file = tiff(
    [[[274, 3, [6]], [330, 4, [-1000]]]], [large], [[[259, 3, [7]], [273, 4, [-1]], [279, 4, [large.length]]]],
  );
  const found = (await preview(file))!;
  expect(found.size).toEqual([3000, 2000]);
  expect(found.jpeg).toHaveLength(large.length + 36);
  expect(EmbeddedPreviews.tiffOrientation(found.jpeg.subarray(12))).toBe(6);
  expect(found.jpeg.subarray(38)).toEqual(large.subarray(2));
});

test("keeps the JPEG's own orientation", async () => {
  const large = jpeg(3000, 2000, { extra: exifApp1(8) });
  expect((await preview(tiff([[[274, 3, [6]], [513, 4, [-1]], [514, 4, [large.length]]]], [large])))?.jpeg).toEqual(large);
});

test("reads RW2's JpgFromRaw", async () => {
  const large = jpeg(1920, 1080);
  const file = tiff([[[0x2e, 7, [-1, large.length]]]], [large]);
  file.set([0x49, 0x49, 0x55, 0x00]);
  expect((await preview(file))?.size).toEqual([1920, 1080]);
});

test("reads the JPEG of a RAF's header", async () => {
  const large = jpeg(1920, 1280, { extra: exifApp1(1) });
  const header = new Uint8Array(200);
  header.set(text('FUJIFILMCCD-RAW 0201FF383501'));
  header.set([...be32(200), ...be32(large.length)], 84);
  expect((await preview(cat(header, large)))?.size).toEqual([1920, 1280]);
});

test("reads a CR3's full-size JPEG and CMT1's orientation", async () => {
  const full = jpeg(6000, 4000);
  const small = jpeg(1620, 1080);
  const canon = box('uuid', [box('CMT1', [tiff([[[274, 3, [8]]]], [])])], CANON);
  // The JPEG's offset is only known once the layout is: ftyp, moov, preview uuid, then the JPEG.
  const build = (offset: number) => {
    const stsz = box('stsz', [be32(0), be32(full.length), be32(1)]);
    const co64 = box('co64', [be32(0), be32(1), be32(0), be32(offset)]);
    const trak = box('trak', [box('mdia', [box('minf', [box('stbl', [stsz, co64])])])]);
    const prvw = box('PRVW', [be32(0), be32(0), be32(0), be32(small.length), small]);
    return cat(box('ftyp', [text('crx '), be32(1)]), box('moov', [canon, trak]), box('uuid', [new Uint8Array(8), prvw], CANON_PREVIEW));
  };
  const head = build(0).length;
  const found = (await preview(cat(build(head), full)))!;
  expect(found.size).toEqual([6000, 4000]);
  expect(EmbeddedPreviews.tiffOrientation(found.jpeg.subarray(12))).toBe(8);
  // Cut off before the full-size JPEG, the smaller one is still there.
  expect((await preview(build(head)))?.size).toEqual([1620, 1080]);
});

test('finds JPEGs by scanning when the structure is unknown', async () => {
  const a = jpeg(100, 100, { extra: cat([0xff, 0xe1, 0x00, 0x12, 0, 0], jpeg(10, 10).subarray(0, 14)) });
  const b = jpeg(400, 300, { sof: 0xc2 });
  const lossless = jpeg(50, 50, { sof: 0xc3 });
  const file = cat([1, 2, 3], a, [9, 9], lossless, b, [7]);
  expect(EmbeddedPreviews.scanForJpegs(file)).toEqual([
    { offset: 3, length: a.length }, { offset: 3 + a.length + 2 + lossless.length, length: b.length },
  ]);
  expect(await preview(file)).toEqual({ size: [400, 300], jpeg: b });
});

test('null when there is no preview', async () => {
  expect(await preview(new Uint8Array(1000))).toBeNull();
  expect(await preview(new Uint8Array())).toBeNull();
});
