// Synthetic raw structures for the parser tests: the builders of the Swift tests' `TestFiles.swift`.

export type Bytes = Uint8Array<ArrayBuffer>;

export const cat = (...parts: ArrayLike<number>[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** A structurally complete JPEG (not decodable): SOF [sof] with the size, a scan with stuffed and restart bytes, EOI. */
export const jpeg = (width: number, height: number, { sof = 0xc0, extra = [] as ArrayLike<number> } = {}): Bytes => cat([0xff, 0xd8], extra, [
  0xff, sof, 0x00, 0x0b, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x01, 0x01, 0x11, 0x00,
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd3, 0x78,
  0xff, 0xd9,
]);

/** An APP1 EXIF segment with only an orientation. */
export const exifApp1 = (orientation: number): number[] => [
  0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0,
  orientation, 0, 0, 0, 0, 0, 0, 0,
];

export const text = (s: string): Bytes => new TextEncoder().encode(s);
export const le16 = (v: number) => [v & 255, (v >> 8) & 255];
export const le32 = (v: number) => [...le16(v), ...le16(v >>> 16)];
export const be32 = (v: number) => le32(v).reverse();

export type Entry = [tag: number, type: number, values: number[]];

/**
 * A little-endian TIFF: IFDs given as entry lists (chained in order), blobs appended after them. Value -(n + 1) is blob n's
 * offset, -(1000 + n) sub-IFD n's offset.
 */
export function tiff(ifds: Entry[][], blobs: Bytes[], subIfds: Entry[][] = []): Bytes {
  const all = [...ifds, ...subIfds];
  let at = 8;
  const placed = (size: number) => (at += size) - size;
  const ifdOffsets = all.map((entries) => placed(2 + entries.length * 12 + 4));
  const blobOffsets = blobs.map((b) => placed(b.length));
  const resolve = (x: number) => (x <= -1000 ? ifdOffsets[ifds.length - x - 1000] : x < 0 ? blobOffsets[-x - 1] : x);
  const written = all.map((entries, k) => cat(
    le16(entries.length),
    ...entries.map(([tag, type, values]) => {
      const x = resolve(values[0]);
      return [...le16(tag), ...le16(type), ...le32(type === 7 ? values[1] : values.length), ...(type === 3 ? [...le16(x), 0, 0] : le32(x))];
    }),
    le32(k + 1 < ifds.length ? ifdOffsets[k + 1] : 0),
  ));
  return cat([0x49, 0x49, 0x2a, 0], le32(8), ...written, ...blobs);
}

/** An ISO base media box. */
export function box(type: string, payload: ArrayLike<number>[], uuid = ''): Bytes {
  const id = (uuid.match(/../g) ?? []).map((hex) => parseInt(hex, 16));
  const body = cat(...payload);
  return cat(be32(8 + id.length + body.length), text(type), id, body);
}

export const CANON = '85c0b687820f11e08111f4ce462b6a48';
export const CANON_PREVIEW = 'eaf42b5e1c984b88b9fbb7dc406e4d16';
