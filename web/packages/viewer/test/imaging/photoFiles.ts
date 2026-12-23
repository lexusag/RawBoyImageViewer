import { be32, cat, le16, le32, text, tiff, type Bytes, type Entry } from '../kit/files.ts';

/** A tag's value: text, whole numbers (SHORT), fractions, or bytes as they are. */
export type TagValue = string | number[] | { fractions: [over: number, under: number][] } | Bytes;

export type TagValues = Record<number, TagValue>;

/** A little-endian TIFF with [ifd0], and [exif] and [gps] behind it. */
export function exifTiff(ifd0: TagValues, exif?: TagValues, gps?: TagValues): Bytes {
  const blobs: Bytes[] = [];
  const types: [ifd: number, entry: number, type: number, count: number][] = [];
  const entries = (tags: TagValues, ifd: number): Entry[] => Object.entries(tags).map(([tag, value], i) => {
    const [type, count, bytes] = encoded(value);
    types.push([ifd, i, type, count]);
    // Written as undefined bytes, then given their type.
    if (bytes.length > 4) return [Number(tag), 7, [-blobs.push(bytes), count]];
    return [Number(tag), 7, [Number(new DataView(cat(bytes, new Uint8Array(4 - bytes.length)).buffer).getUint32(0, true)), count]];
  });
  const sub = [exif, gps].filter((t) => t !== undefined);
  const first: Entry[] = [...entries(ifd0, 0), ...sub.map((t, i): Entry => [t === exif ? 0x8769 : 0x8825, 4, [-1000 - i]])];
  const ifds = [first, ...sub.map((t, i) => entries(t, i + 1))];
  const file = tiff([ifds[0]], blobs, ifds.slice(1));
  const starts = ifds.map((_, k) => 8 + ifds.slice(0, k).reduce((n, e) => n + 6 + e.length * 12, 0));
  for (const [ifd, entry, type, count] of types) {
    file.set([...le16(type), ...le32(count)], starts[ifd] + 2 + entry * 12 + 2);
  }
  return file;
}

function encoded(value: TagValue): [type: number, count: number, bytes: Bytes] {
  if (typeof value === 'string') {
    const bytes = text(`${value}\0`);
    return [2, bytes.length, bytes];
  }
  if (Array.isArray(value)) return [3, value.length, cat(...value.map(le16))];
  if (value instanceof Uint8Array) return [7, value.length, value];
  return [10, value.fractions.length, cat(...value.fractions.flat().map(le32))];
}

/** A JPEG's segment. */
export const segment = (marker: number, ...parts: ArrayLike<number>[]): Bytes => {
  const body = cat(...parts);
  return cat([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255], body);
};

/** A JPEG of [segments], with an 8-bit frame but nothing to decode. */
export const jpegOf = (...segments: Bytes[]): Bytes =>
  cat([0xff, 0xd8], ...segments, segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), segment(0xda), [0xff, 0xd9]);

export const exifSegment = (exif: Bytes) => segment(0xe1, text('Exif\0\0'), exif);
export const xmpSegment = (xmp: string) => segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0'), text(xmp));

/** An ICC profile that only has a name, as version 2 writes it or as version 4 does. */
export function iccProfile(name: string, version: 2 | 4): Bytes {
  const wide = cat(...[...name].map((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255]));
  const tag = version === 2
    ? cat(text('desc'), be32(0), be32(name.length + 1), text(`${name}\0`))
    : cat(text('mluc'), be32(0), be32(2), be32(12), text('deDE'), be32(2), be32(40), text('enUS'), be32(wide.length), be32(42), [0, 88], wide);
  return cat(new Uint8Array(128), be32(1), text('desc'), be32(144), be32(tag.length), tag);
}
