import { ascii, type ByteSource } from './ByteSource.ts';
import { ifdValue, photoIfds, type Ifd } from './Ifd.ts';
import { PhotoOrder } from './PhotoOrder.ts';

const TAG_DATE_TIME = 0x0132;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_DATE_TIME_DIGITIZED = 0x9004;

const TYPE_ASCII = 2;

/** The first of [tags] that holds a valid EXIF date, else null. */
async function dateIn(source: ByteSource, ifd: Ifd | null, ...tags: number[]): Promise<string | null> {
  for (const tag of tags) {
    const value = await ifdValue(source, ifd, tag, 19);
    const date = value?.type === TYPE_ASCII ? PhotoOrder.validDate(ascii(value.bytes, 0, 19)) : null;
    if (date) return date;
  }
  return null;
}

/**
 * When a photo was shot, for ordering the browser: EXIF's DateTimeOriginal (else when it was digitised or last written, from
 * IFD0's DateTime), found where `photoIfds` finds the EXIF. Anything without it there (HEIC, PNG): null; callers fall back to
 * the file's date.
 */
export const CaptureDate = {
  /** The capture date as an EXIF date ("YYYY:MM:DD HH:MM:SS", sorts as text), or null. */
  async find(source: ByteSource): Promise<string | null> {
    const { ifd0, exif } = await photoIfds(source);
    return (await dateIn(source, exif, TAG_DATE_TIME_ORIGINAL, TAG_DATE_TIME_DIGITIZED)) ?? dateIn(source, ifd0, TAG_DATE_TIME);
  },
};
