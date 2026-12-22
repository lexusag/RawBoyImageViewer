import { expect, test } from 'vitest';
import { BytesSource, CaptureDate } from '../../src/kit/index.ts';
import { be32, box, CANON, cat, text, tiff, type Bytes } from './files.ts';

/** A TIFF: IFD0 with DateTime [ifd0Date] and, when given, an EXIF IFD with DateTimeOriginal. */
const dated = (ifd0Date: string, exifDate?: string): Bytes => {
  const ascii = (s: string) => text(`${s}\0`);
  // Type 2 (ASCII) entries count characters: written as type 7, then given their type.
  const file = exifDate === undefined
    ? tiff([[[0x0132, 7, [-1, 20]]]], [ascii(ifd0Date)])
    : tiff([[[0x0132, 7, [-1, 20]], [0x8769, 4, [-1000]]]], [ascii(ifd0Date), ascii(exifDate)], [[[0x9003, 7, [-2, 20]]]]);
  file[8 + 2 + 2] = 2;
  if (exifDate !== undefined) file[8 + 2 + 2 * 12 + 4 + 2 + 2] = 2;
  return file;
};

/** A JPEG holding [exif] in APP1 (nothing decodable after it). */
const jpegWith = (exif: Bytes): Bytes => {
  const size = 2 + 6 + exif.length;
  return cat([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 255], text('Exif\0\0'), exif, [0xff, 0xda, 0, 2, 0xff, 0xd9]);
};

const date = (file: Bytes) => CaptureDate.find(new BytesSource(file));

test('TIFF raws: the EXIF IFD first, else IFD0', async () => {
  expect(await date(dated('2026:08:15 10:00:00', '2026:08:14 19:03:27'))).toBe('2026:08:14 19:03:27');
  expect(await date(dated('2026:08:15 10:00:00'))).toBe('2026:08:15 10:00:00');
  // A camera without a set clock.
  expect(await date(dated('2026:08:15 10:00:00', '0000:00:00 00:00:00'))).toBe('2026:08:15 10:00:00');
});

test('JPEGs and RAFs: their JPEG', async () => {
  const j = jpegWith(dated('2026:08:15 10:00:00', '2026:07:01 06:30:00'));
  expect(await date(j)).toBe('2026:07:01 06:30:00');
  const header = new Uint8Array(100);
  header.set(text('FUJIFILMCCD-RAW 0201'));
  header.set(be32(100), 84);
  expect(await date(cat(header, j))).toBe('2026:07:01 06:30:00');
});

test('CR3: CMT2, else CMT1', async () => {
  const cr3 = (...cmt: Bytes[]) => cat(box('ftyp', [text('crx ')]), box('moov', [box('uuid', cmt, CANON)]));
  const cmt1 = box('CMT1', [dated('2026:08:15 10:00:00')]);
  const exifIfd = dated('2026:05:05 05:05:05');
  exifIfd.set([0x03, 0x90], 10); // DateTimeOriginal
  expect(await date(cr3(cmt1, box('CMT2', [exifIfd])))).toBe('2026:05:05 05:05:05');
  expect(await date(cr3(cmt1))).toBe('2026:08:15 10:00:00');
});

test('null for files without one', async () => {
  expect(await date(new Uint8Array(64))).toBeNull();
  expect(await date(new Uint8Array())).toBeNull();
});
