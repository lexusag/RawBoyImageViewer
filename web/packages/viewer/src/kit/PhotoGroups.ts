import { extensionOf, PhotoFileType } from './PhotoFileType.ts';

/** One photo of a folder: its files sharing a base name (a RAW + JPEG pair is one photo) and their sidecars. */
export interface PhotoGroup {
  /** The base name of [main]. */
  stem: string;
  /** The file shown and opened: the raw when there is one. */
  main: string;
  /** The other files of the photo (the JPEG of a RAW + JPEG pair); they go to the bin with it. */
  companions: string[];
  /**
   * Existing XMP sidecars: NAME.xmp (Lightroom, Capture One), NAME.EXT.xmp (darktable) and darktable's duplicates'
   * NAME_01.EXT.xmp.
   */
  sidecars: string[];
}

/** [name] as names compare: whatever its case, and however its accents are written (macOS splits them from the letter). */
export const fold = (name: string) => name.toLowerCase().normalize('NFC');

const isRaw = (name: string) => PhotoFileType.of(name) === 'raw';
const isPhoto = (name: string) => PhotoFileType.of(name) !== null;
const isSidecar = (name: string) => extensionOf(name) === 'xmp';
const isJpeg = (name: string) => ['jpg', 'jpeg'].includes(extensionOf(name));

/** [name] without its last extension ("IMG_1.CR2.xmp" → "IMG_1.CR2"). A leading dot is not an extension. */
function stem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** darktable's duplicate naming: the photo's stem, "_" and the version number, then its extension. */
const DUPLICATE = /^(.*)_[0-9]+(\.[^.]+)$/s;

/** The main file is a raw when there is one, and a video (a Live Photo's clip) only when it is alone. */
function rank(name: string): number {
  if (isRaw(name)) return 0;
  return PhotoFileType.of(name) === 'video' ? 2 : 1;
}

const collator = new Intl.Collator(undefined, { numeric: true });
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** File names in the order the system's file manager lists them. */
const natural = (a: string, b: string) => collator.compare(a, b) || byText(a, b);

function append(map: Map<string, string[]>, key: string, name: string) {
  const list = map.get(key);
  if (list) list.push(name);
  else map.set(key, [name]);
}

/**
 * What RawBoy Video writes beside a take `NAME.rbraw`: sound, motion data and the summary. They are the take's
 * companions, so they are copied, moved and renamed with it.
 */
const isTakeFile = (name: string) => /.\.(json|motion|wav)$/i.test(name);

/** Groups a folder's file names into photos, in natural name order; other files are ignored. Names compare case-insensitively. */
function group(names: readonly string[]): PhotoGroup[] {
  const photos = names.filter(isPhoto);
  const photoNames = new Set(photos.map(fold));
  const byStem = new Map<string, string[]>();
  for (const name of photos) append(byStem, fold(stem(name)), name);

  const sidecars = new Map<string, string[]>();
  for (const name of names.filter(isSidecar)) {
    // NAME.xmp belongs to NAME; NAME.CR2.xmp to NAME.CR2's stem.
    const inner = stem(name);
    let key = fold(isPhoto(inner) ? stem(inner) : inner);
    // darktable's duplicates of NAME.CR2 are NAME_01.CR2.xmp, NAME_02.CR2.xmp…, with no file of their own.
    const duplicate = DUPLICATE.exec(inner);
    if (duplicate && !photoNames.has(fold(inner))) {
      const original = duplicate[1] + duplicate[2];
      if (photoNames.has(fold(original))) key = fold(stem(original));
    }
    append(sidecars, key, name);
  }

  const takeFiles = new Map<string, string[]>();
  for (const name of names.filter(isTakeFile)) append(takeFiles, fold(stem(name)), name);

  const groups: PhotoGroup[] = [];
  for (const [key, files] of byStem) {
    const [first, ...others] = files.sort((a, b) => rank(a) - rank(b) || natural(a, b));
    const all = (sidecars.get(key) ?? []).sort(byText);
    // Without a raw, NAME.jpg and NAME.jpeg are two pictures, not a pair: each is its own photo.
    const split = rank(first) !== 0 && isJpeg(first);
    const mains = [first, ...(split ? others.filter(isJpeg) : [])];
    const companions = split ? others.filter((name) => !isJpeg(name)) : others;
    if (files.some((name) => fold(name).endsWith('.rbraw'))) companions.push(...(takeFiles.get(key) ?? []).sort(byText));
    mains.forEach((main, i) => {
      // NAME.EXT.xmp goes with its own file; a bare NAME.xmp with the first photo.
      const own = (sidecar: string) => {
        const inner = stem(sidecar);
        return isPhoto(inner) ? fold(inner) === fold(main) : i === 0;
      };
      groups.push({
        stem: stem(main),
        main,
        companions: i === 0 ? companions : [],
        sidecars: mains.length === 1 ? all : all.filter(own),
      });
    });
  }
  return groups.sort((a, b) => natural(a.main, b.main));
}

/**
 * [name] with [suffix] after the photo's [stem] ("IMG_1.CR2.xmp", stem "IMG_1", "-2" → "IMG_1-2.CR2.xmp"), so a photo
 * moved under another name keeps its sidecars matched.
 */
function withSuffix(name: string, photoStem: string, suffix: string): string {
  const at = name.toLowerCase().startsWith(photoStem.toLowerCase()) ? photoStem.length : stem(name).length;
  return name.slice(0, at) + suffix + name.slice(at);
}

/** The Mac Viewer's `PhotoGroups`: keep the two in step (`Fixtures/names.json` checks both). */
export const PhotoGroups = { stem, group, withSuffix };
