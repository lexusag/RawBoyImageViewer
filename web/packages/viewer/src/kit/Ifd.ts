import { ascii, u16, u32, u8, type ByteSource } from './ByteSource.ts';
import { boxes, CANON_UUID, isTiff } from './EmbeddedPreview.ts';

/** An IFD of the TIFF structure at [base], which its offsets count from. */
export interface Ifd {
  readonly base: number;
  readonly le: boolean;
  readonly bytes: Uint8Array;
  /** Tag → where its entry is in [bytes]. */
  readonly tags: ReadonlyMap<number, number>;
}

/** A tag's value as it is stored. */
export interface IfdValue {
  /** 2 ASCII, 3 SHORT, 5 RATIONAL… */
  readonly type: number;
  readonly count: number;
  /** What was read of it: fewer bytes than the count says for a large one. */
  readonly bytes: Uint8Array;
}

/** What a photo's EXIF consists of; each null where the file has none. */
export interface PhotoIfds {
  readonly ifd0: Ifd | null;
  readonly exif: Ifd | null;
  /** Read when asked for: it can be anywhere in the file, and few need it. */
  readonly gps: () => Promise<Ifd | null>;
}

const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;

/** Bytes for each value of a TIFF type, by its number. */
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** The IFD at [at] of the structure at [base]; null when it isn't one. */
async function readIfd(source: ByteSource, base: number, at: number, le: boolean): Promise<Ifd | null> {
  if (at === 0 || base + at + 2 > source.size) return null;
  const n = u16(await source.read(base + at, 2), 0, le);
  if (n === 0 || n > 1000) return null;
  const bytes = await source.read(base + at + 2, n * 12);
  const tags = new Map<number, number>();
  for (let p = 0; p + 12 <= bytes.length; p += 12) tags.set(u16(bytes, p, le), p);
  return { base, le, bytes, tags };
}

/** The first IFD of the TIFF structure at [base]. */
async function firstIfd(source: ByteSource, base: number): Promise<Ifd | null> {
  const header = await source.read(base, 8);
  const le = u8(header, 0) === 0x49;
  return readIfd(source, base, u32(header, 4, le), le);
}

/** The value of [tag], at most [most] bytes of it; null when [ifd] doesn't have it. */
export async function ifdValue(source: ByteSource, ifd: Ifd | null, tag: number, most = 4096): Promise<IfdValue | null> {
  const p = ifd?.tags.get(tag);
  if (!ifd || p === undefined) return null;
  const { base, le, bytes } = ifd;
  const type = u16(bytes, p + 2, le);
  const count = u32(bytes, p + 4, le);
  const length = (SIZES[type] ?? 0) * count;
  if (length === 0) return null;
  const value = length <= 4
    ? bytes.subarray(p + 8, p + 8 + length)
    : await source.read(base + u32(bytes, p + 8, le), Math.min(length, most));
  return { type, count, bytes: value };
}

/** The IFDs of the TIFF structure at [base]: a raw's or a TIFF's own, or what an EXIF segment holds. */
export async function tiffIfds(source: ByteSource, base: number): Promise<PhotoIfds> {
  const ifd0 = await firstIfd(source, base);
  const pointed = async (tag: number) => {
    const p = ifd0?.tags.get(tag);
    return ifd0 && p !== undefined ? readIfd(source, base, u32(ifd0.bytes, p + 8, ifd0.le), ifd0.le) : null;
  };
  return { ifd0, exif: await pointed(TAG_EXIF_IFD), gps: () => pointed(TAG_GPS_IFD) };
}

export interface JpegSegment {
  readonly marker: number;
  /** Where its contents are, after the length. */
  readonly start: number;
  readonly length: number;
}

/** The segments of the JPEG at [offset] up to its picture, the frame header included; none when it isn't a JPEG. */
export async function* jpegSegments(source: ByteSource, offset: number): AsyncGenerator<JpegSegment, void> {
  if (u16(await source.read(offset, 2), 0, false) !== 0xffd8) return;
  let at = offset + 2;
  for (let i = 0; i < 64 && at + 4 <= source.size; i++) {
    const m = await source.read(at, 4);
    const marker = u8(m, 1);
    if (u8(m, 0) !== 0xff || marker === 0xda || marker === 0xd9) return;
    if (marker === 0xff) {
      at++; // fill byte
      continue;
    }
    const size = u16(m, 2, false);
    if (size < 2) return;
    yield { marker, start: at + 4, length: size - 2 };
    at += 2 + size;
  }
}

const NOTHING: PhotoIfds = { ifd0: null, exif: null, gps: async () => null };

/** What the EXIF segment of the JPEG at [offset] holds. */
async function jpegIfds(source: ByteSource, offset: number): Promise<PhotoIfds> {
  for await (const { marker, start, length } of jpegSegments(source, offset)) {
    if (marker === 0xe1 && length > 14 && ascii(await source.read(start, 4), 0, 4) === 'Exif') return tiffIfds(source, start + 6);
  }
  return NOTHING;
}

/** Canon CR3: moov's Canon box holds CMT1 (IFD0), CMT2 (the EXIF IFD) and CMT4 (GPS), each a little TIFF. */
async function cr3Ifds(source: ByteSource): Promise<PhotoIfds> {
  const moov = (await boxes(source, 0, source.size)).find((b) => b.type === 'moov');
  const canon = moov && (await boxes(source, moov.start, moov.end)).find((b) => b.uuid === CANON_UUID);
  if (!canon) return NOTHING;
  const inner = await boxes(source, canon.start, canon.end);
  const ifdOf = async (type: string) => {
    const box = inner.find((b) => b.type === type);
    return box ? firstIfd(source, box.start) : null;
  };
  return { ifd0: await ifdOf('CMT1'), exif: await ifdOf('CMT2'), gps: () => ifdOf('CMT4') };
}

/** Where a RAF's embedded JPEG is, which carries the camera's EXIF; null for other files. [head] is the file's start. */
async function rafJpeg(source: ByteSource, head: Uint8Array): Promise<number | null> {
  return ascii(head, 0, 15) === 'FUJIFILMCCD-RAW' ? u32(await source.read(84, 4), 0, false) : null;
}

/**
 * The EXIF of a raw or a JPEG, reading only the bytes needed, never decoding anything:
 * - TIFF-based raws (DNG, CR2, NEF, ARW, ORF, RW2, PEF...): IFD0 and what it points to.
 * - CR3: Canon's boxes.
 * - RAF and JPEG: the JPEG's APP1 (a RAF's embedded JPEG carries the camera's EXIF).
 */
export async function photoIfds(source: ByteSource): Promise<PhotoIfds> {
  const head = await source.read(0, 16);
  if (head.length < 16) return NOTHING;
  const raf = await rafJpeg(source, head);
  if (raf !== null) return jpegIfds(source, raf);
  if (ascii(head, 4, 8) === 'ftyp') return cr3Ifds(source);
  if (isTiff(head)) return tiffIfds(source, 0);
  return jpegIfds(source, 0);
}

/** Reads the value [at] a place of the bytes, by TIFF type. */
const READERS: Record<number, (v: DataView, at: number, le: boolean) => number> = {
  1: (v, at) => v.getUint8(at),
  3: (v, at, le) => v.getUint16(at, le),
  4: (v, at, le) => v.getUint32(at, le),
  5: (v, at, le) => v.getUint32(at, le) / v.getUint32(at + 4, le),
  6: (v, at) => v.getInt8(at),
  7: (v, at) => v.getUint8(at),
  8: (v, at, le) => v.getInt16(at, le),
  9: (v, at, le) => v.getInt32(at, le),
  10: (v, at, le) => v.getInt32(at, le) / v.getInt32(at + 4, le),
  11: (v, at, le) => v.getFloat32(at, le),
  12: (v, at, le) => v.getFloat64(at, le),
  13: (v, at, le) => v.getUint32(at, le),
};

/** The numbers [value] holds, as far as it was read; a fraction by zero is NaN or infinite. None for text. */
export function ifdNumbers({ type, bytes }: IfdValue, le: boolean): number[] {
  const read = READERS[type];
  if (!read) return [];
  const size = SIZES[type];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: Math.floor(bytes.length / size) }, (_, i) => read(view, i * size, le));
}
