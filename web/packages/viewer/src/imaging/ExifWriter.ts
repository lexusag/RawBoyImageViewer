import { ifdValue, photoIfds, type ByteSource, type Ifd, type IfdValue } from '../kit/index.ts';

/** What is worth keeping of a photo's first IFD; the rest describes how its pixels are stored. */
const IFD0_TAGS = [
  0x010e, 0x010f, 0x0110, 0x0131, 0x0132, 0x013b, 0x8298, // description, make, model, software, date, artist, copyright
  0x4746, 0x4749, 0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f, // rating, and Windows' title, comment, author, keywords and subject
];
/** What some raws (Android's DNGs) keep in the first IFD, though it belongs into the EXIF one. */
const MISPLACED_TAGS = [
  0x829a, 0x829d, 0x8822, 0x8827, 0x9003, 0x9004, 0x9201, 0x9202, 0x9203, 0x9204, 0x9205, 0x9206, 0x9207, 0x9208, 0x9209, 0x920a,
];
/** The maker's note, whose offsets would be wrong anywhere else, the pointer to the interoperability IFD, and the old size. */
const LEFT_OUT = new Set([0x927c, 0xa005, 0xa002, 0xa003]);

const ORIENTATION = 0x0112;
const EXIF_IFD = 0x8769;
const GPS_IFD = 0x8825;
const [SHORT, LONG] = [3, 4];

/** Values longer than this are some program's own. */
const MOST = 4096;
/** What a JPEG segment holds besides its length and "Exif". */
const MOST_IN_SEGMENT = 0xffff - 8;

type Tags = Map<number, IfdValue>;

async function valuesOf(source: ByteSource, ifd: Ifd | null, tags: Iterable<number>): Promise<Tags> {
  const values: Tags = new Map();
  for (const tag of tags) {
    const value = await ifdValue(source, ifd, tag, MOST + 1);
    if (value && value.bytes.length <= MOST) values.set(tag, value);
  }
  return values;
}

/** One IFD: its entries in the order of their tags, then the values that don't fit into them. [at] is where it starts. */
function ifdBytes(tags: Tags, at: number, le: boolean): Uint8Array {
  const entries = [...tags].sort(([a], [b]) => a - b);
  const head = 2 + entries.length * 12 + 4;
  const even = (n: number) => n + (n % 2);
  const outside = (bytes: Uint8Array) => (bytes.length > 4 ? even(bytes.length) : 0);
  const ifd = new Uint8Array(head + entries.reduce((sum, [, { bytes }]) => sum + outside(bytes), 0));
  const view = new DataView(ifd.buffer);
  view.setUint16(0, entries.length, le);
  let next = head;
  entries.forEach(([tag, { type, count, bytes }], i) => {
    const entry = 2 + i * 12;
    view.setUint16(entry, tag, le);
    view.setUint16(entry + 2, type, le);
    view.setUint32(entry + 4, count, le);
    if (bytes.length <= 4) return ifd.set(bytes, entry + 8);
    view.setUint32(entry + 8, at + next, le);
    ifd.set(bytes, next);
    next += outside(bytes);
  });
  return ifd;
}

export const ExifWriter = {
  /**
   * What the photo in [source] says about itself, for a JPEG of [size] made from it, whose pixels are upright: the camera, the
   * exposure, dates and names, and the place unless [removeLocation]. A TIFF structure; null when there is nothing to say.
   */
  async copied(
    source: ByteSource, { size, removeLocation }: { size: { width: number; height: number }; removeLocation: boolean },
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    const from = await photoIfds(source);
    const gpsIfd = removeLocation ? null : await from.gps();
    const le = (from.ifd0 ?? from.exif)?.le;
    // One structure has one byte order; no camera mixes them.
    if (le === undefined || [from.exif, gpsIfd].some((ifd) => ifd && ifd.le !== le)) return null;

    const number = (type: number, value: number): IfdValue => {
      const bytes = new Uint8Array(4);
      const view = new DataView(bytes.buffer);
      if (type === SHORT) view.setUint16(0, value, le);
      else view.setUint32(0, value, le);
      return { type, count: 1, bytes };
    };
    const ifd0 = await valuesOf(source, from.ifd0, IFD0_TAGS);
    const own = [...(from.exif?.tags.keys() ?? [])].filter((tag) => !LEFT_OUT.has(tag));
    const exif = new Map([...(await valuesOf(source, from.ifd0, MISPLACED_TAGS)), ...(await valuesOf(source, from.exif, own))]);
    const gps = await valuesOf(source, gpsIfd, gpsIfd?.tags.keys() ?? []);
    exif.set(0xa002, number(LONG, size.width)).set(0xa003, number(LONG, size.height));
    ifd0.set(ORIENTATION, number(SHORT, 1)).set(EXIF_IFD, number(LONG, 0));
    if (gps.size > 0) ifd0.set(GPS_IFD, number(LONG, 0));

    const exifAt = 8 + ifdBytes(ifd0, 8, le).length;
    const exifPart = ifdBytes(exif, exifAt, le);
    const gpsAt = exifAt + exifPart.length;
    ifd0.set(EXIF_IFD, number(LONG, exifAt));
    if (gps.size > 0) ifd0.set(GPS_IFD, number(LONG, gpsAt));
    const parts = [ifdBytes(ifd0, 8, le), exifPart, ...(gps.size > 0 ? [ifdBytes(gps, gpsAt, le)] : [])];

    const tiff = new Uint8Array(8 + parts.reduce((sum, part) => sum + part.length, 0));
    if (tiff.length > MOST_IN_SEGMENT) return null;
    const view = new DataView(tiff.buffer);
    tiff.fill((le ? 'I' : 'M').charCodeAt(0), 0, 2);
    view.setUint16(2, 42, le);
    view.setUint32(4, 8, le);
    let at = 8;
    for (const part of parts) {
      tiff.set(part, at);
      at += part.length;
    }
    return tiff;
  },

  /** [jpeg] with [tiff] as its EXIF segment, right at its start. */
  into(jpeg: Uint8Array<ArrayBuffer>, tiff: Uint8Array): Uint8Array<ArrayBuffer> {
    const length = tiff.length + 8;
    const segment = [0xff, 0xe1, length >> 8, length & 255, ...new TextEncoder().encode('Exif'), 0, 0];
    const whole = new Uint8Array(jpeg.length + segment.length + tiff.length);
    whole.set(jpeg.subarray(0, 2));
    whole.set(segment, 2);
    whole.set(tiff, 2 + segment.length);
    whole.set(jpeg.subarray(2), 2 + segment.length + tiff.length);
    return whole;
  },
};
