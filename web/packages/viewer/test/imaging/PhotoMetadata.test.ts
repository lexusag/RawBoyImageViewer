import { expect, test } from 'vitest';
import { PhotoMetadata } from '../../src/imaging/index.ts';
import { BytesSource } from '../../src/kit/index.ts';
import { be32, box, CANON, cat, le32, text, type Bytes } from '../kit/files.ts';
import { exifSegment, exifTiff, iccProfile, jpegOf, segment, type TagValues } from './photoFiles.ts';

const read = (file: Bytes, isRaw = false) => PhotoMetadata.read(new BytesSource(file), isRaw);

const CAMERA: TagValues = { 0x010f: 'FUJIFILM', 0x0110: 'GFX 50R', 0x0131: 'Ver 2.00', 0x013b: 'Наталя', 0x8298: 'CC BY' };
const SHOT: TagValues = {
  0x829a: { fractions: [[1, 240]] }, 0x829d: { fractions: [[28, 10]] }, 0x8822: [3], 0x8827: [100], 0x9003: '2026:03:01 12:23:15',
  0x9204: { fractions: [[-2, 3]] }, 0x9207: [5], 0x9209: [16], 0x920a: { fractions: [[63, 1]] }, 0xa001: [1], 0xa403: [0], 0xa405: [50],
  0xa431: '71A01234', 0xa433: 'FUJIFILM', 0xa434: 'GF63mmF2.8 R WR',
};
const PLACE: TagValues = {
  1: 'S', 2: { fractions: [[12, 1], [2, 1], [5403, 100]] }, 3: 'W', 4: { fractions: [[77, 1], [3, 1], [0, 1]] },
  5: new Uint8Array([1]), 6: { fractions: [[1304, 10]] },
};

test('everything a JPEG says', async () => {
  const metadata = await read(jpegOf(exifSegment(exifTiff(CAMERA, SHOT, PLACE))));
  expect(metadata).toEqual({
    camera: 'FUJIFILM GFX 50R', lens: 'FUJIFILM GF63mmF2.8 R WR', taken: new Date(2026, 2, 1, 12, 23, 15), shutter: '1/240 s',
    aperture: 'f/2.8', iso: 'ISO 100', bias: '−0.7 EV', focalLength: '63 mm (50 mm in 35 mm terms)', program: 'Aperture priority',
    metering: 'Multi-segment', flash: 'Off', whiteBalance: 'Auto', colourProfile: 'sRGB IEC61966-2.1', bitDepth: 8,
    coordinates: '12.0483° S, 77.0500° W', latitude: -(12 + 2 / 60 + 54.03 / 3600), longitude: -(77 + 3 / 60),
    altitude: '130 m below sea level', software: 'Ver 2.00', artist: 'Наталя', copyright: 'CC BY', serialNumber: '71A01234',
  });
  expect(PhotoMetadata.exposureSummary(metadata)).toBe('1/240 s  ·  f/2.8  ·  ISO 100');
});

test('nothing in it: nothing to show', async () => {
  for (const file of [jpegOf(), new Uint8Array(), new Uint8Array(64), text('II*\0')]) {
    const { bitDepth: _, ...metadata } = await read(file);
    expect(new Set(Object.values(metadata))).toEqual(new Set([null]));
    expect(PhotoMetadata.exposureSummary(await read(file))).toBeNull();
  }
});

test('raws: from a DNG that keeps the exposure in IFD0, a RAF and a CR3', async () => {
  const dng = await read(exifTiff({ ...CAMERA, ...SHOT, 0xa431: '', 0xc62f: 'DNG-7' }), true);
  expect(dng).toMatchObject({ shutter: '1/240 s', iso: 'ISO 100', serialNumber: 'DNG-7', colourProfile: null, bitDepth: null });

  const header = new Uint8Array(100);
  header.set(text('FUJIFILMCCD-RAW 0201'));
  header.set(be32(100), 84);
  const raf = cat(header, jpegOf(exifSegment(exifTiff(CAMERA, SHOT))));
  expect(await read(raf, true)).toMatchObject({ camera: 'FUJIFILM GFX 50R', aperture: 'f/2.8' });

  const boxes = [box('CMT1', [exifTiff(CAMERA)]), box('CMT2', [exifTiff(SHOT)]), box('CMT4', [exifTiff(PLACE)])];
  const cr3 = cat(box('ftyp', [text('crx '), new Uint8Array(8)]), box('moov', [box('uuid', boxes, CANON)]));
  expect(await read(cr3, true)).toMatchObject({ camera: 'FUJIFILM GFX 50R', lens: 'FUJIFILM GF63mmF2.8 R WR', altitude: '130 m below sea level' });
});

test('values cameras write when they know nothing', async () => {
  const unknown = exifTiff({}, {
    0x829d: { fractions: [[0, 0]] }, 0x920a: { fractions: [[0, 1]] }, 0xa433: 'SONY', 0xa434: '----', 0x8827: [65535], 0x8832: [128],
  });
  expect(await read(jpegOf(exifSegment(unknown)))).toMatchObject({ aperture: null, focalLength: null, lens: null, iso: 'ISO 128' });
});

test('colour profiles by name, also one that takes two segments', async () => {
  const part = (n: number, of: number, bytes: Bytes) => segment(0xe2, text('ICC_PROFILE\0'), [n, of], bytes);
  const profile = iccProfile('Adobe RGB (1998)', 2);
  expect((await read(jpegOf(part(2, 2, profile.subarray(150)), part(1, 2, profile.subarray(0, 150))))).colourProfile).toBe('Adobe RGB (1998)');
  expect((await read(jpegOf(part(1, 1, iccProfile('Display P3', 4))))).colourProfile).toBe('Display P3');
});

test('PNG', async () => {
  const chunk = (type: string, ...parts: ArrayLike<number>[]) => cat(be32(cat(...parts).length), text(type), ...parts, be32(0));
  const start = [cat([0x89], text('PNG\r\n\x1a\n')), chunk('IHDR', be32(1), be32(1), [16, 2, 0, 0, 0])];
  const png = cat(...start, chunk('iCCP', text('Display P3\0'), [0, 1]), chunk('IDAT', [1, 2]), chunk('eXIf', exifTiff(CAMERA, SHOT)), chunk('IEND'));
  expect(await read(png)).toMatchObject({ camera: 'FUJIFILM GFX 50R', iso: 'ISO 100', bitDepth: 16, colourProfile: 'Display P3' });
  expect(await read(cat(...start, chunk('sRGB', [0]), chunk('IEND')))).toMatchObject({ colourProfile: 'sRGB IEC61966-2.1', camera: null });
});

test('WebP', async () => {
  const chunk = (type: string, body: Bytes) => cat(text(type), le32(body.length), body, new Uint8Array(body.length % 2));
  const chunks = cat(chunk('VP8X', new Uint8Array(10)), chunk('ICCP', iccProfile('Display P3', 4)), chunk('EXIF', exifTiff(CAMERA, SHOT)));
  expect(await read(cat(text('RIFF'), le32(4 + chunks.length), text('WEBP'), chunks)))
    .toMatchObject({ camera: 'FUJIFILM GFX 50R', bitDepth: 8, colourProfile: 'Display P3' });
});

test('HEIC', async () => {
  const exif = cat(be32(0), exifTiff(CAMERA, SHOT));
  const infe = (id: number, type: string) => box('infe', [[2, 0, 0, 0, 0, id, 0, 0], text(type), [0]]);
  const file = (offset: number) => cat(
    box('ftyp', [text('heic'), be32(0)]),
    box('meta', [
      be32(0),
      box('iinf', [be32(0), [0, 2], infe(1, 'hvc1'), infe(2, 'Exif')]),
      box('iprp', [box('ipco', [
        box('colr', [text('nclx'), [0, 1, 0, 13, 0, 1, 0x80]]), box('colr', [text('prof'), iccProfile('Display P3', 4)]), box('pixi', [be32(0), [3, 10, 10, 10]]),
      ])]),
      // Version 1, four bytes for offsets and lengths, one extent each.
      box('iloc', [[1, 0, 0, 0, 0x44, 0, 0, 2],
        [0, 1, 0, 0, 0, 0, 0, 1], be32(9), be32(9),
        [0, 2, 0, 0, 0, 0, 0, 1], be32(offset), be32(exif.length)]),
    ]),
  );
  const at = file(0).length + 8;
  expect(await read(cat(file(at), box('mdat', [exif]))))
    .toMatchObject({ camera: 'FUJIFILM GFX 50R', shutter: '1/240 s', bitDepth: 10, colourProfile: 'Display P3' });
});
