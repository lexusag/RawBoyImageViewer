import {
  ascii, EmbeddedPreviews, ifdNumbers, ifdValue, jpegSegments, photoIfds, tiffIfds, u16, u32, u8, type ByteSource, type PhotoIfds,
} from '../kit/index.ts';

/** What a photo file's headers hold, found without decoding the picture. */
export interface PhotoHeaders extends PhotoIfds {
  /** The colour profile's name. */
  readonly profile: string | null;
  /** Bits per channel; null for raws, whose cameras each count their own way. */
  readonly depth: number | null;
  /** The XMP packet inside the file. */
  readonly xmp: string | null;
}

const NO_IFDS: PhotoIfds = { ifd0: null, exif: null, gps: async () => null };

/** No profile or XMP packet worth reading is larger. */
const MOST = 4 << 20;

const SRGB = 'sRGB IEC61966-2.1';

/** [isRaw] tells a raw from a TIFF, which only the file's name does. */
export async function readHeaders(source: ByteSource, isRaw: boolean): Promise<PhotoHeaders> {
  const head = await source.read(0, 16);
  if (ascii(head, 1, 4) === 'PNG') return pngHeaders(source);
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return webpHeaders(source);
  if (ascii(head, 4, 8) === 'ftyp' && ascii(head, 8, 11) !== 'crx') return heifHeaders(source);
  const ifds = await photoIfds(source);
  if (EmbeddedPreviews.isTiff(head)) return tiffHeaders(source, ifds, isRaw);
  if (ascii(head, 4, 8) === 'ftyp') return { ...ifds, profile: null, depth: null, xmp: await cr3Xmp(source) };
  return isRaw ? { ...ifds, profile: null, depth: null, xmp: null } : jpegHeaders(source, ifds);
}

const TAG_BITS_PER_SAMPLE = 0x0102;
const TAG_XMP = 0x02bc;
const TAG_ICC = 0x8773;

async function tiffHeaders(source: ByteSource, ifds: PhotoIfds, isRaw: boolean): Promise<PhotoHeaders> {
  const { ifd0 } = ifds;
  const xmp = await ifdValue(source, ifd0, TAG_XMP, MOST);
  if (isRaw) return { ...ifds, profile: null, depth: null, xmp: xmp && textOf(xmp.bytes) };
  const icc = await ifdValue(source, ifd0, TAG_ICC, MOST);
  const bits = await ifdValue(source, ifd0, TAG_BITS_PER_SAMPLE);
  return {
    ...ifds,
    profile: icc && profileName(icc.bytes),
    depth: (bits && ifd0 && ifdNumbers(bits, ifd0.le)[0]) ?? null,
    xmp: xmp && textOf(xmp.bytes),
  };
}

const XMP_SEGMENT = 'http://ns.adobe.com/xap/1.0/\0';
const ICC_SEGMENT = 'ICC_PROFILE\0';

async function jpegHeaders(source: ByteSource, ifds: PhotoIfds): Promise<PhotoHeaders> {
  let depth: number | null = null;
  let xmp: string | null = null;
  /** A profile larger than a segment is in several, numbered from 1. */
  const icc: Uint8Array[] = [];
  for await (const { marker, start, length } of jpegSegments(source, 0)) {
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      depth = u8(await source.read(start, 1), 0);
      break;
    }
    if (marker !== 0xe1 && marker !== 0xe2) continue;
    const bytes = await source.read(start, length);
    if (marker === 0xe1 && ascii(bytes, 0, XMP_SEGMENT.length) === XMP_SEGMENT) xmp ??= textOf(bytes.subarray(XMP_SEGMENT.length));
    if (marker === 0xe2 && ascii(bytes, 0, ICC_SEGMENT.length) === ICC_SEGMENT) {
      icc[u8(bytes, ICC_SEGMENT.length)] = bytes.subarray(ICC_SEGMENT.length + 2);
    }
  }
  return { ...ifds, profile: profileName(joined(icc.filter(Boolean))), depth, xmp };
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

async function pngHeaders(source: ByteSource): Promise<PhotoHeaders> {
  const found = { ...NO_IFDS, profile: null as string | null, depth: null as number | null, xmp: null as string | null };
  let at = 8;
  for (let i = 0; i < 4096 && at + 8 <= source.size; i++) {
    const header = await source.read(at, 8);
    const length = u32(header, 0, false);
    const start = at + 8;
    const read = () => source.read(start, Math.min(length, MOST));
    switch (ascii(header, 4, 8)) {
      case 'IHDR':
        found.depth = u8(await source.read(start, 9), 8);
        break;
      case 'sRGB':
        found.profile ??= SRGB;
        break;
      case 'iCCP': {
        // A name writers make up, how it is compressed, then the profile.
        const bytes = await read();
        const end = Math.max(bytes.indexOf(0), 0);
        found.profile = profileName(await inflated(bytes.slice(end + 2))) ?? textOf(bytes.subarray(0, end));
        break;
      }
      case 'eXIf':
        Object.assign(found, await tiffIfds(source, start));
        break;
      case 'iTXt':
        found.xmp ??= pngXmp(await read());
        break;
      case 'IEND':
        return found;
    }
    at = start + length + 4;
  }
  return found;
}

/** [bytes] unpacked; nothing when they are damaged. */
async function inflated(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  try {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  } catch {
    return new Uint8Array();
  }
}

const PNG_XMP = 'XML:com.adobe.xmp\0';

/** The XMP in an iTXt chunk: a keyword, whether it is compressed (never, for XMP), then a language and a translated keyword. */
function pngXmp(bytes: Uint8Array): string | null {
  if (ascii(bytes, 0, PNG_XMP.length) !== PNG_XMP || u8(bytes, PNG_XMP.length) !== 0) return null;
  const language = bytes.indexOf(0, PNG_XMP.length + 2);
  const keyword = bytes.indexOf(0, language + 1);
  return language < 0 || keyword < 0 ? null : textOf(bytes.subarray(keyword + 1));
}

async function webpHeaders(source: ByteSource): Promise<PhotoHeaders> {
  const found = { ...NO_IFDS, profile: null as string | null, depth: 8, xmp: null as string | null };
  let at = 12;
  for (let i = 0; i < 4096 && at + 8 <= source.size; i++) {
    const header = await source.read(at, 8);
    const length = u32(header, 4, true);
    const start = at + 8;
    const read = () => source.read(start, Math.min(length, MOST));
    switch (ascii(header, 0, 4)) {
      case 'ICCP':
        found.profile = profileName(await read());
        break;
      case 'EXIF':
        Object.assign(found, await tiffIfds(source, start + (ascii(await source.read(start, 4), 0, 4) === 'Exif' ? 6 : 0)));
        break;
      case 'XMP ':
        found.xmp = textOf(await read());
        break;
    }
    at = start + length + (length % 2);
  }
  return found;
}

const CR3_XMP = 'be7acfcb97a942e89c71999491e3afac';

async function cr3Xmp(source: ByteSource): Promise<string | null> {
  const box = (await EmbeddedPreviews.boxes(source, 0, source.size)).find((b) => b.uuid === CR3_XMP);
  return box ? textOf(await source.read(box.start, Math.min(box.end - box.start, MOST))) : null;
}

/** HEIC and AVIF: the "meta" box lists the file's items (pictures, EXIF, XMP), where they are and what they are like. */
async function heifHeaders(source: ByteSource): Promise<PhotoHeaders> {
  const inside = async (box: { start: number; end: number } | undefined, skip = 0) =>
    (box ? EmbeddedPreviews.boxes(source, box.start + skip, box.end) : []);
  const top = await inside({ start: 0, end: source.size });
  const meta = await inside(top.find((b) => b.type === 'meta'), 4);
  const contents = async (type: string) => {
    const box = meta.find((b) => b.type === type);
    return box ? source.read(box.start, Math.min(box.end - box.start, MOST)) : new Uint8Array();
  };

  const found = { ...NO_IFDS, profile: null as string | null, depth: null as number | null, xmp: null as string | null };
  const properties = await inside((await inside(meta.find((b) => b.type === 'iprp'))).find((b) => b.type === 'ipco'));
  for (const { type, start, end } of properties) {
    if (type === 'pixi') found.depth ??= u8(await source.read(start, 6), 5);
    if (type !== 'colr') continue;
    const colour = await source.read(start, Math.min(end - start, MOST));
    const kind = ascii(colour, 0, 4);
    // A profile says more than the numbers of a video standard, which can stand beside it.
    if (kind === 'prof' || kind === 'rICC') found.profile = profileName(colour.subarray(4)) ?? found.profile;
    if (kind === 'nclx') found.profile ??= standardName(u16(colour, 4, false), u16(colour, 6, false));
  }

  const places = itemPlaces(await contents('iloc'));
  const items = await contents('iinf');
  const version = u8(items, 0);
  const listed = meta.find((b) => b.type === 'iinf');
  for (const { type, start, end } of await inside(listed, version === 0 ? 6 : 8)) {
    if (type !== 'infe') continue;
    const item = await source.read(start, Math.min(end - start, 256));
    const wide = u8(item, 0) >= 3;
    const place = places.get(wide ? u32(item, 4, false) : u16(item, 4, false));
    const kind = ascii(item, wide ? 10 : 8, wide ? 14 : 12);
    if (!place) continue;
    if (kind === 'Exif') {
      // The TIFF starts this far after the four bytes that say so.
      const skip = u32(await source.read(place.offset, 4), 0, false);
      Object.assign(found, await tiffIfds(source, place.offset + 4 + skip));
    } else if (kind === 'mime' && textOf(item.subarray(wide ? 14 : 12))?.includes('application/rdf+xml')) {
      found.xmp ??= textOf(await source.read(place.offset, Math.min(place.length, MOST)));
    }
  }
  return found;
}

/** Where the items of an "iloc" box are in the file; left out are those inside another box, which photos don't use for this. */
function itemPlaces(b: Uint8Array): Map<number, { offset: number; length: number }> {
  const places = new Map<number, { offset: number; length: number }>();
  const version = u8(b, 0);
  const [offsetSize, lengthSize] = [u8(b, 4) >> 4, u8(b, 4) & 15];
  const [baseSize, indexSize] = [u8(b, 5) >> 4, version === 0 ? 0 : u8(b, 5) & 15];
  let at = 6;
  const next = (size: number) => {
    let value = 0;
    for (const end = at + size; at < end; at++) value = value * 256 + u8(b, at);
    return value;
  };
  const count = next(version < 2 ? 2 : 4);
  for (let i = 0; i < count && at < b.length; i++) {
    const id = next(version < 2 ? 2 : 4);
    const method = version === 0 ? 0 : next(2) & 15;
    next(2);
    const base = next(baseSize);
    const extents = next(2);
    for (let e = 0; e < extents && at < b.length; e++) {
      next(indexSize);
      const offset = base + next(offsetSize);
      const length = next(lengthSize);
      if (method === 0 && e === 0) places.set(id, { offset, length });
    }
  }
  return places;
}

/** The name of colours given as a video standard's numbers (ITU-T H.273). */
function standardName(primaries: number, transfer: number): string | null {
  if (primaries === 1) return transfer === 13 ? SRGB : 'Rec. 709';
  return { 9: 'Rec. 2020', 12: 'Display P3' }[primaries] ?? null;
}

/** What an ICC profile calls itself. */
export function profileName(icc: Uint8Array): string | null {
  const count = Math.min(u32(icc, 128, false), 100);
  for (let i = 0; i < count; i++) {
    const entry = 132 + i * 12;
    if (ascii(icc, entry, entry + 4) !== 'desc') continue;
    const start = u32(icc, entry + 4, false);
    const tag = icc.subarray(start, start + u32(icc, entry + 8, false));
    // Version 2 writes plain text, version 4 a list of translations.
    if (ascii(tag, 0, 4) === 'desc') return textOf(tag.subarray(12, 12 + u32(tag, 8, false)));
    if (ascii(tag, 0, 4) !== 'mluc') return null;
    const records = Array.from({ length: Math.min(u32(tag, 8, false), 100) }, (_, k) => 16 + k * u32(tag, 12, false));
    const record = records.find((r) => ascii(tag, r, r + 2) === 'en') ?? records[0];
    if (record === undefined) return null;
    const at = u32(tag, record + 8, false);
    return new TextDecoder('utf-16be').decode(tag.subarray(at, at + u32(tag, record + 4, false))).replace(/\0/g, '').trim() || null;
  }
  return null;
}

/** [bytes] as text, without the padding around it: UTF-8, or Latin-1 where it isn't; null when there is nothing in it. */
export function textOf(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('latin1').decode(bytes);
  }
  // Some cameras write more after the text's end; a string of several (EXIF's Copyright) becomes lines.
  return text.split('\0').map((t) => t.trim()).filter(Boolean).join('\n') || null;
}
