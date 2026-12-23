import { ascii, u16, u32, u64be, u8, type ByteSource } from './ByteSource.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/** A JPEG in a raw file, as [EmbeddedPreviews.find] finds it. */
export interface EmbeddedPreview {
  /** Where the JPEG is in the file. */
  readonly offset: number;
  readonly length: number;
  /** Size of the JPEG as stored (before orientation). */
  readonly width: number;
  readonly height: number;
  /** The EXIF orientation inside the JPEG, 0 if it has none. */
  readonly jpegOrientation: number;
  /** The raw's own orientation (IFD0, CR3's CMT1), 0 if none. */
  readonly rawOrientation: number;
}

/** A stretch of a file that may hold a JPEG. */
export interface Candidate {
  readonly offset: number;
  readonly length: number;
}

interface JpegInfo {
  width: number;
  height: number;
  orientation: number;
}

interface Found {
  candidates: Candidate[];
  /** The raw's own orientation, 0 if none. */
  orientation: number;
}

/** How much of a file's start the fallback scan reads. */
const SCAN_BYTES = 16 << 20;

/** The largest embedded preview of [source], or null if there is none. */
async function find(source: ByteSource): Promise<EmbeddedPreview | null> {
  const head = await source.read(0, 16);
  let found: Found = { candidates: [], orientation: 0 };
  if (ascii(head, 0, 15) === 'FUJIFILMCCD-RAW') {
    const v = await source.read(84, 8);
    found.candidates.push({ offset: u32(v, 0, false), length: u32(v, 4, false) });
  } else if (ascii(head, 4, 8) === 'ftyp') {
    found = await cr3Candidates(source);
  } else if (isTiff(head)) {
    found = await tiffCandidates(source, 0);
  }
  const best = (await largest(source, found.candidates))
    ?? (await largest(source, scanForJpegs(await source.read(0, SCAN_BYTES))));
  if (!best) return null;
  const { orientation: jpegOrientation, ...rest } = best;
  return { ...rest, jpegOrientation, rawOrientation: found.orientation };
}

/**
 * [preview]'s bytes, with an EXIF orientation added when the raw's orientation applies (the JPEG's own wins: Fujifilm's
 * carries one), so decoders show it upright.
 */
async function jpeg(preview: EmbeddedPreview, source: ByteSource): Promise<Bytes> {
  const bytes = await source.read(preview.offset, preview.length);
  return preview.jpegOrientation === 0 && preview.rawOrientation > 1 ? withOrientation(bytes, preview.rawOrientation) : bytes;
}

/** The candidate holding the biggest real (not lossless) JPEG. */
async function largest(source: ByteSource, candidates: readonly Candidate[]): Promise<(Candidate & JpegInfo) | null> {
  let best: (Candidate & JpegInfo) | null = null;
  for (const c of candidates) {
    if (c.length < 20 || c.offset + c.length > source.size) continue;
    const info = await jpegInfo(source, c.offset, c.length);
    if (info && (!best || info.width * info.height > best.width * best.height)) best = { ...c, ...info };
  }
  return best;
}

/** II/MM followed by 42, or the magics Olympus (ORF: "RO", "RS") and Panasonic (RW2: 0x55) use instead. */
export function isTiff(b: Uint8Array): boolean {
  const order = ascii(b, 0, 2);
  return b.length >= 4 && (order === 'II' || order === 'MM') && [42, 0x4f52, 0x5352, 0x55].includes(u16(b, 2, order === 'II'));
}

const TAG_ORIENTATION = 274;
const TAG_COMPRESSION = 259;
const TAG_STRIP_OFFSETS = 273;
const TAG_STRIP_BYTE_COUNTS = 279;
const TAG_SUB_IFDS = 330;
const TAG_JPEG_OFFSET = 513;
const TAG_JPEG_LENGTH = 514;
const TAG_RW2_JPEG = 0x2e;

const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_IFD = 13;

/** At most this many values of an entry are read. */
const MAX_VALUES = 64;

/**
 * Preview candidates of the TIFF structure at [base] (offsets in it are relative to [base]) and IFD0's orientation (0 if
 * none).
 */
async function tiffCandidates(source: ByteSource, base: number): Promise<Found> {
  const header = await source.read(base, 8);
  const le = u8(header, 0) === 0x49;
  const candidates: Candidate[] = [];
  let orientation = 0;
  let first = true;
  const queue = [u32(header, 4, le)];
  const seen = new Set<number>();
  while (queue.length > 0 && seen.size < 32) {
    const at = queue.shift()!;
    if (at === 0 || seen.has(at) || base + at + 2 > source.size) continue;
    seen.add(at);
    const n = u16(await source.read(base + at, 2), 0, le);
    if (n === 0 || n > 1000) continue;
    const ifd = await source.read(base + at + 2, n * 12 + 4);
    /** Tag → where its entry is in [ifd]. */
    const tags = new Map<number, number>();
    for (let i = 0; i < n; i++) tags.set(u16(ifd, i * 12, le), i * 12);

    /** The whole numbers of [tag], none when it isn't there or holds something else. */
    const values = async (tag: number): Promise<number[]> => {
      const p = tags.get(tag);
      if (p === undefined) return [];
      const type = u16(ifd, p + 2, le);
      if (type !== TYPE_SHORT && type !== TYPE_LONG && type !== TYPE_IFD) return [];
      const size = type === TYPE_SHORT ? 2 : 4;
      const count = u32(ifd, p + 4, le);
      const wanted = Math.min(count, MAX_VALUES);
      const data = size * count <= 4
        ? ifd.subarray(p + 8, p + 12)
        : await source.read(base + u32(ifd, p + 8, le), size * wanted);
      return Array.from({ length: wanted }, (_, k) => (size === 2 ? u16(data, k * 2, le) : u32(data, k * 4, le)));
    };
    const one = async (tag: number): Promise<number> => (await values(tag))[0] ?? 0;

    if (first) orientation = await one(TAG_ORIENTATION);
    first = false;
    const jpegOffset = await one(TAG_JPEG_OFFSET);
    const jpegLength = await one(TAG_JPEG_LENGTH);
    if (jpegOffset && jpegLength) candidates.push({ offset: base + jpegOffset, length: jpegLength });
    if ([6, 7].includes(await one(TAG_COMPRESSION))) {
      const offsets = await values(TAG_STRIP_OFFSETS);
      const counts = await values(TAG_STRIP_BYTE_COUNTS);
      if (offsets.length === 1 && counts.length === 1) candidates.push({ offset: base + offsets[0], length: counts[0] });
    }
    const rw2 = tags.get(TAG_RW2_JPEG);
    if (rw2 !== undefined && u32(ifd, rw2 + 4, le) > 4) {
      candidates.push({ offset: base + u32(ifd, rw2 + 8, le), length: u32(ifd, rw2 + 4, le) });
    }
    queue.push(...(await values(TAG_SUB_IFDS)), u32(ifd, n * 12, le));
  }
  return { candidates, orientation };
}

export const CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';
const CANON_PREVIEW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16';

export interface Box {
  readonly type: string;
  /** Start of the box's payload (after the header and, for uuid boxes, the 16-byte uuid). */
  readonly start: number;
  readonly end: number;
  readonly uuid: string;
}

/** The boxes of an ISO base media file between [from] and [to]. */
export async function boxes(source: ByteSource, from: number, to: number): Promise<Box[]> {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to && out.length < 256) {
    const h = await source.read(at, 32);
    if (h.length < 8) break;
    let size = u32(h, 0, false);
    const type = ascii(h, 4, 8);
    let header = 8;
    if (size === 1) {
      size = u64be(h, 8);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header) break;
    let uuid = '';
    if (type === 'uuid') {
      uuid = Array.from({ length: 16 }, (_, i) => u8(h, header + i).toString(16).padStart(2, '0')).join('');
      header += 16;
    }
    out.push({ type, start: at + header, end: Math.min(at + size, to), uuid });
    at += size;
  }
  return out;
}

const ofType = (list: readonly Box[], type: string) => list.find((b) => b.type === type);
const ofUuid = (list: readonly Box[], uuid: string) => list.find((b) => b.uuid === uuid);

/** Canon CR3: track 1's full-size JPEG and the PRVW preview; orientation from CMT1 (a TIFF with IFD0). */
async function cr3Candidates(source: ByteSource): Promise<Found> {
  const inside = (box: Box | undefined) => (box ? boxes(source, box.start, box.end) : Promise.resolve([]));
  const top = await boxes(source, 0, source.size);
  const moov = await inside(ofType(top, 'moov'));
  const cmt1 = ofType(await inside(ofUuid(moov, CANON_UUID)), 'CMT1');
  const orientation = cmt1 ? (await tiffCandidates(source, cmt1.start)).orientation : 0;
  const candidates: Candidate[] = [];

  let track = await inside(ofType(moov, 'trak'));
  for (const type of ['mdia', 'minf', 'stbl']) track = await inside(ofType(track, type));
  const stsz = ofType(track, 'stsz');
  const co64 = ofType(track, 'co64');
  const stco = ofType(track, 'stco');
  if (stsz && (co64 || stco)) {
    const sizes = await source.read(stsz.start, 16);
    candidates.push({
      offset: co64
        ? u64be(await source.read(co64.start + 8, 8), 0)
        : u32(await source.read(stco!.start + 8, 4), 0, false),
      length: u32(sizes, 4, false) || u32(sizes, 12, false),
    });
  }

  const preview = ofUuid(top, CANON_PREVIEW_UUID);
  // 8 bytes, then the PRVW box: header, 12 bytes of fields, the JPEG's length, the JPEG.
  const prvw = preview && ofType(await boxes(source, preview.start + 8, preview.end), 'PRVW');
  if (prvw) candidates.push({ offset: prvw.start + 16, length: u32(await source.read(prvw.start + 12, 4), 0, false) });
  return { candidates, orientation };
}

/** SOF0-SOF2: a baseline, extended or progressive JPEG's frame. */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xc2;
/** The other frames (lossless ones are raw sensor data); C4, C8 and CC are no frames. */
const isOtherFrame = (marker: number) => marker >= 0xc3 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/**
 * Size and orientation of the JPEG at [offset], read from its markers up to the frame header; null when it isn't a
 * baseline, extended or progressive JPEG.
 */
async function jpegInfo(source: ByteSource, offset: number, length: number): Promise<JpegInfo | null> {
  if (u16(await source.read(offset, 2), 0, false) !== 0xffd8) return null;
  const end = offset + length;
  let at = offset + 2;
  let orientation = 0;
  for (let i = 0; i < 64 && at + 4 <= end; i++) {
    const m = await source.read(at, 4);
    if (m.length < 4 || m[0] !== 0xff) return null;
    const marker = m[1];
    if (marker === 0xff) {
      at++; // fill byte
      continue;
    }
    const size = u16(m, 2, false);
    if (isFrame(marker)) {
      const frame = await source.read(at + 4, 5);
      const height = u16(frame, 1, false);
      const width = u16(frame, 3, false);
      return width > 0 && height > 0 ? { width, height, orientation } : null;
    }
    if (isOtherFrame(marker) || marker === 0xda) return null;
    if (marker === 0xe1 && orientation === 0 && size > 16) {
      const app1 = await source.read(at + 4, Math.min(size, 4096) - 2);
      if (ascii(app1, 0, 4) === 'Exif') orientation = tiffOrientation(app1.subarray(6));
    }
    at += 2 + size;
  }
  return null;
}

/** The EXIF orientation of the JPEG that is all of [source], 0 if it has none or isn't a JPEG. */
async function jpegOrientation(source: ByteSource): Promise<number> {
  return (await jpegInfo(source, 0, source.size))?.orientation ?? 0;
}

/** IFD0's Orientation in the TIFF bytes [b] (an EXIF payload), 0 if absent. */
function tiffOrientation(b: Uint8Array): number {
  if (b.length < 8 || !isTiff(b)) return 0;
  const le = b[0] === 0x49;
  const ifd = u32(b, 4, le);
  const n = u16(b, ifd, le);
  for (let p = ifd + 2; p < ifd + 2 + n * 12 && p + 12 <= b.length; p += 12) {
    if (u16(b, p, le) === TAG_ORIENTATION) return u16(b, p + 8, le);
  }
  return 0;
}

/**
 * Complete baseline/progressive JPEG streams in [b]: from SOI through the markers to the scan, then the entropy-coded data
 * up to EOI (thumbnails inside APP segments are skipped with their segment).
 */
function scanForJpegs(b: Uint8Array): Candidate[] {
  const found: Candidate[] = [];
  let i = b.indexOf(0xff);
  while (i >= 0 && i + 4 < b.length && found.length < 16) {
    let next = i + 1;
    if (b[i + 1] === 0xd8 && b[i + 2] === 0xff) {
      const end = jpegEnd(b, i);
      if (end > 0) found.push({ offset: i, length: end - i });
      next = end > 0 ? end : i + 2;
    }
    i = b.indexOf(0xff, next);
  }
  return found;
}

/** The offset after the EOI of the JPEG starting at [start] in [b], or -1 if it isn't a complete one. */
function jpegEnd(b: Uint8Array, start: number): number {
  let at = start + 2;
  let framed = false;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return -1;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (isOtherFrame(marker)) return -1;
    if (isFrame(marker)) framed = true;
    at += 2 + u16(b, at + 2, false);
    if (marker !== 0xda) continue;
    if (!framed) return -1;
    // Entropy-coded data: FF 00 is a stuffed byte and FF D0-D7 restart markers; other markers end the scan (progressive
    // JPEGs have several scans).
    for (;;) {
      at = b.indexOf(0xff, at);
      if (at < 0 || at + 1 >= b.length) return -1;
      const next = b[at + 1];
      if (next === 0xd9) return at + 2;
      if (next === 0xff) at++;
      else if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) at += 2;
      else break; // another segment (DHT, SOS...) follows
    }
  }
  return -1;
}

/** [jpeg] with an APP1 EXIF segment holding only [orientation] inserted after SOI. */
function withOrientation(bytes: Uint8Array, orientation: number): Bytes {
  const app1 = [
    0xff, 0xe1, 0x00, 0x22, // APP1, length 34
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const out = new Uint8Array(bytes.length + app1.length);
  out.set(bytes.subarray(0, 2));
  out.set(app1, 2);
  out.set(bytes.subarray(2), 2 + app1.length);
  return out;
}

/**
 * The JPEG preview a camera embedded in its raw file, found without decoding the raw, so a folder of raws opens in seconds.
 *
 * - TIFF-based raws (DNG, CR2, NEF, ARW, PEF, ORF, RW2, SRW, 3FR, ERF, ...): every IFD (IFD0's chain and SubIFDs) is
 *   searched for JPEGInterchangeFormat, single-strip JPEG data and RW2's JpgFromRaw.
 * - CR3: track 1 (the full-size JPEG) and the PRVW preview; orientation from CMT1.
 * - RAF: the JPEG offset in the header.
 * - Anything else, or when the above find nothing: a scan of the file's start for JPEG streams.
 *
 * Only baseline/progressive JPEGs count (raws keep their sensor data as lossless JPEG too); the largest wins. DNG 1.7's JPEG
 * XL previews are not looked for: the host's raw decoder gives those.
 */
export const EmbeddedPreviews = { find, jpeg, isTiff, boxes, jpegOrientation, tiffOrientation, scanForJpegs, withOrientation };
