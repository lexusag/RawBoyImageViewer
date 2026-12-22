import { ascii, u16, u32, u8, type ByteSource } from './ByteSource.ts';
import { boxes, CANON_UUID, isTiff } from './EmbeddedPreview.ts';
import { PhotoOrder } from './PhotoOrder.ts';

const TAG_DATE_TIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_DATE_TIME_DIGITIZED = 0x9004;

/** An IFD of the TIFF structure at [base], which its offsets count from. */
interface Ifd {
  base: number;
  le: boolean;
  bytes: Uint8Array;
  /** Tag → where its entry is in [bytes]. */
  tags: Map<number, number>;
}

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

/** The first of [tags] that holds a valid EXIF date, else null. */
async function dateIn(source: ByteSource, ifd: Ifd | null, ...tags: number[]): Promise<string | null> {
  if (!ifd) return null;
  const { base, le, bytes } = ifd;
  for (const tag of tags) {
    const p = ifd.tags.get(tag);
    // ASCII, 20 bytes with its NUL, so never inline in the entry.
    if (p === undefined || u16(bytes, p + 2, le) !== 2 || u32(bytes, p + 4, le) < 19) continue;
    const date = PhotoOrder.validDate(ascii(await source.read(base + u32(bytes, p + 8, le), 19), 0, 19));
    if (date) return date;
  }
  return null;
}

/** The date in the TIFF structure at [base]: the EXIF IFD's capture date, else IFD0's DateTime. */
async function tiffDate(source: ByteSource, base: number): Promise<string | null> {
  const ifd0 = await firstIfd(source, base);
  if (!ifd0) return null;
  const p = ifd0.tags.get(TAG_EXIF_IFD);
  const exif = p === undefined ? null : await readIfd(source, base, u32(ifd0.bytes, p + 8, ifd0.le), ifd0.le);
  return (await dateIn(source, exif, TAG_DATE_TIME_ORIGINAL, TAG_DATE_TIME_DIGITIZED)) ?? dateIn(source, ifd0, TAG_DATE_TIME);
}

/** The date in the EXIF segment of the JPEG at [offset], else null. */
async function jpegDate(source: ByteSource, offset: number): Promise<string | null> {
  if (u16(await source.read(offset, 2), 0, false) !== 0xffd8) return null;
  let at = offset + 2;
  for (let i = 0; i < 32 && at + 4 <= source.size; i++) {
    const m = await source.read(at, 8);
    const marker = u8(m, 1);
    if (u8(m, 0) !== 0xff || marker === 0xda || marker === 0xd9) return null;
    const size = u16(m, 2, false);
    if (marker === 0xe1 && size > 16 && ascii(m, 4, 8) === 'Exif') return tiffDate(source, at + 10);
    at += 2 + size;
  }
  return null;
}

/** Canon CR3: moov's Canon box holds CMT1 (IFD0) and CMT2 (the EXIF IFD), each a little TIFF. */
async function cr3Date(source: ByteSource): Promise<string | null> {
  const moov = (await boxes(source, 0, source.size)).find((b) => b.type === 'moov');
  const canon = moov && (await boxes(source, moov.start, moov.end)).find((b) => b.uuid === CANON_UUID);
  if (!canon) return null;
  const inner = await boxes(source, canon.start, canon.end);
  const ifdOf = async (type: string) => {
    const box = inner.find((b) => b.type === type);
    return box ? firstIfd(source, box.start) : null;
  };
  return (await dateIn(source, await ifdOf('CMT2'), TAG_DATE_TIME_ORIGINAL, TAG_DATE_TIME_DIGITIZED))
    ?? dateIn(source, await ifdOf('CMT1'), TAG_DATE_TIME);
}

/**
 * When a photo was shot, for ordering the browser: EXIF's DateTimeOriginal (else when it was digitised or last written),
 * found as `EmbeddedPreviews` finds previews, reading only the bytes needed, never decoding the raw.
 *
 * - TIFF-based raws (DNG, CR2, NEF, ARW, ORF, RW2, PEF...): IFD0's EXIF IFD, else IFD0's DateTime.
 * - CR3: CMT2 (the EXIF IFD), else CMT1 (IFD0).
 * - RAF and JPEG: the JPEG's APP1 EXIF (a RAF's embedded JPEG carries the camera's EXIF).
 * - Anything else (HEIC, PNG): null; callers fall back to the file's date.
 */
export const CaptureDate = {
  /** The capture date as an EXIF date ("YYYY:MM:DD HH:MM:SS", sorts as text), or null. */
  async find(source: ByteSource): Promise<string | null> {
    const head = await source.read(0, 16);
    if (head.length < 16) return null;
    if (ascii(head, 0, 15) === 'FUJIFILMCCD-RAW') return jpegDate(source, u32(await source.read(84, 4), 0, false));
    if (ascii(head, 4, 8) === 'ftyp') return cr3Date(source);
    if (isTiff(head)) return tiffDate(source, 0);
    return u16(head, 0, false) === 0xffd8 ? jpegDate(source, 0) : null;
  },
};
