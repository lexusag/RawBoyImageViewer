import type { FileHost, RestoreToken } from '../host/FileHost.ts';
import { HostError } from '../host/HostError.ts';
import { CropRect, FileSource, PhotoGroups, type Size2D } from '../kit/index.ts';
import { ExifWriter } from './ExifWriter.ts';
import { loadFullResolution, typeOf, type ImagingHosts } from './ImageLoader.ts';
import { drawable, jpegOf } from './pictureCanvas.ts';
import type { Picture } from './Pictures.ts';

/** An aspect ratio to crop to on export, width : height. */
export type ExportCrop = '3:4' | '4:5' | '1:1' | '1.91:1' | '9:16';

/** How photos are exported: always as JPEG in sRGB. */
export interface ExportOptions {
  /** The long edge in pixels; null keeps the full size. */
  readonly longEdge: number | null;
  /** The short edge in pixels; null leaves it free. With a long edge too, the smaller result wins. */
  readonly shortEdge: number | null;
  /** Cut out of the middle of the photo, or of its crop; null keeps the photo's own shape. */
  readonly crop: ExportCrop | null;
  /** 0 to 1. */
  readonly quality: number;
  /** Leaves out where the photo was taken. */
  readonly removeLocation: boolean;
  /** A file of the same name goes to the Recycle Bin, instead of the new one getting a number. Never in the photo's own folder. */
  readonly replaceExisting: boolean;
  /** Added to each name: "_web" makes IMG_1.jpg IMG_1_web.jpg. */
  readonly nameSuffix: string;
  /** The same as [replaceExisting] in the photo's own folder. A raw is never replaced: what is made is a JPEG. */
  readonly replaceOriginals: boolean;
}

const defaults: ExportOptions = {
  longEdge: 3000, shortEdge: null, crop: null, quality: 0.9, removeLocation: false, replaceExisting: false, nameSuffix: '',
  replaceOriginals: false,
};

const crops: readonly ExportCrop[] = ['3:4', '4:5', '1:1', '1.91:1', '9:16'];
const INSTAGRAM_SHORT_EDGE = 1440;
const LONG_EDGES = [64, 20000] as const;

const isEdge = (value: unknown): value is number | null => value === null || (typeof value === 'number' && value >= 1);

export const ExportOptions = {
  defaults,
  crops,
  /** The long edges to choose from; null: full size. */
  sizes: [null, 5000, 4000, 3000, 2000, 1080] as const,
  longEdgeRange: LONG_EDGES,
  instagramShortEdge: INSTAGRAM_SHORT_EDGE,

  /** What was saved as [value]; what is missing or makes no sense is as at first. */
  from(value: unknown): ExportOptions {
    const saved = (typeof value === 'object' && value !== null ? value : {}) as Record<keyof ExportOptions, unknown>;
    const same = <K extends keyof ExportOptions>(key: K) =>
      (typeof saved[key] === typeof defaults[key] ? saved[key] : defaults[key]) as ExportOptions[K];
    return {
      longEdge: isEdge(saved.longEdge) ? saved.longEdge : defaults.longEdge,
      shortEdge: isEdge(saved.shortEdge) ? saved.shortEdge : null,
      crop: crops.find((crop) => crop === saved.crop) ?? null,
      quality: Math.min(1, Math.max(0.1, same('quality'))),
      removeLocation: same('removeLocation'),
      replaceExisting: same('replaceExisting'),
      nameSuffix: same('nameSuffix'),
      replaceOriginals: same('replaceOriginals'),
    };
  },

  /** Instagram's size, 1440 px on the short edge, cropped to 3:4 unless [base] already has a crop. */
  instagram: (base: ExportOptions): ExportOptions => ({ ...base, longEdge: null, shortEdge: INSTAGRAM_SHORT_EDGE, crop: base.crop ?? '3:4' }),

  /** A typed long edge: whole pixels within [longEdgeRange], else null. */
  parseLongEdge(text: string): number | null {
    const pixels = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
    return pixels >= LONG_EDGES[0] && pixels <= LONG_EDGES[1] ? pixels : null;
  },

  /** [text] without what can't be in a file name. */
  suffix: (text: string): string => text.replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, ''),
};

/** One photo to export. */
export interface ExportItem {
  readonly path: string;
  /** The orientation a sidecar sets. */
  readonly orientation?: number;
  readonly crop?: CropRect;
  /** The folder it goes to, made if it isn't there. */
  readonly destination: string;
}

const ratioOf = (crop: ExportCrop) => {
  const [width, height] = crop.split(':').map(Number);
  return width / height;
};

/** What a photo of [size] becomes: the part of it that is kept, and its size in pixels, never enlarged. */
function planned(size: Size2D, crop: CropRect, options: ExportOptions): { crop: CropRect; width: number; height: number } {
  const part = Exporter.effectiveCrop(crop, options.crop, size);
  const width = CropRect.width(part) * size.width;
  const height = CropRect.height(part) * size.height;
  const scale = Math.min(1, (options.longEdge ?? Infinity) / Math.max(width, height), (options.shortEdge ?? Infinity) / Math.min(width, height));
  const pixels = (edge: number) => Math.max(1, Math.round(edge * scale));
  if (options.crop === null) return { crop: part, width: pixels(width), height: pixels(height) };
  return { crop: part, ...Exporter.exactSize(pixels(Math.min(width, height)), ratioOf(options.crop)) };
}

/** Makes JPEGs of photos: resized, turned and cropped as their sidecars say, with the photo's EXIF. */
export const Exporter = {
  /** [crop] cut to [aspect] around its middle, on a photo of [size]. */
  effectiveCrop(crop: CropRect, aspect: ExportCrop | null, { width, height }: Size2D): CropRect {
    if (aspect === null || !(width > 0 && height > 0)) return crop;
    const ratio = ratioOf(aspect);
    const w = Math.min(CropRect.width(crop) * width, CropRect.height(crop) * height * ratio);
    const h = w / ratio;
    const x = ((crop.left + crop.right) / 2) * width;
    const y = ((crop.top + crop.bottom) / 2) * height;
    return { left: (x - w / 2) / width, top: (y - h / 2) / height, right: (x + w / 2) / width, bottom: (y + h / 2) / height };
  },

  /** The size at [ratio] (width / height) whose short edge is [short]: whole pixels, for whoever resizes anything else. */
  exactSize: (short: number, ratio: number): Size2D => (ratio < 1
    ? { width: short, height: Math.max(1, Math.round(short / ratio)) }
    : { width: Math.max(1, Math.round(short * ratio)), height: short }),

  /**
   * Exports a photo and gives the new file's path: "[stem][suffix].jpg", numbered when that is taken, unless the options say to
   * replace it.
   */
  async export(hosts: ImagingHosts, item: ExportItem, options: ExportOptions): Promise<string> {
    const { files } = hosts;
    const { paths } = files;
    const jpeg = await render(hosts, item, options);
    await files.mkdir(item.destination);
    const own = paths.parent(item.path);
    const isOwn = own !== null && paths.same(own, item.destination);
    const stem = PhotoGroups.stem(paths.name(item.path)) + ExportOptions.suffix(options.nameSuffix);
    if (!(isOwn ? options.replaceOriginals : options.replaceExisting)) return Exporter.writeNew(files, item.destination, stem, jpeg);
    const target = paths.join(item.destination, `${stem}.jpg`);
    await replace(files, target, jpeg);
    return target;
  },

  /** Writes [jpeg] as "[stem].jpg", or "[stem]-1.jpg" and so on: the first name that is free. */
  async writeNew(files: FileHost, folder: string, stem: string, jpeg: Uint8Array<ArrayBuffer>): Promise<string> {
    for (let k = 0; ; k++) {
      const path = files.paths.join(folder, `${stem}${k === 0 ? '' : `-${k}`}.jpg`);
      if (await exists(files, path)) continue;
      await files.writeFileAtomic(path, jpeg);
      return path;
    }
  },
};

async function exists(files: FileHost, path: string): Promise<boolean> {
  try {
    await files.stat(path);
    return true;
  } catch (e) {
    if (e instanceof HostError && e.code === 'notFound') return false;
    throw e;
  }
}

/** Puts [bytes] in the place of [target], which goes to the Recycle Bin where there is one. */
async function replace(files: FileHost, target: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  let old: RestoreToken | undefined;
  if (files.can.recycle && (await exists(files, target))) {
    const { recycled, failed } = await files.recycle([target]);
    old = recycled[0]?.token;
    // Without a Recycle Bin, the write takes the old one's place: replacing it was asked for.
    const error = failed[0]?.error;
    if (error && !(error instanceof HostError && error.code === 'noRecycleBin')) throw error;
  }
  try {
    await files.writeFileAtomic(target, bytes);
  } catch (e) {
    if (old !== undefined) await files.restore(old, target).catch(() => {});
    throw e;
  }
}

async function render(hosts: ImagingHosts, { path, orientation, crop = CropRect.full }: ExportItem, options: ExportOptions) {
  const isPlain = CropRect.isFull(crop) && options.crop === null && options.shortEdge === null;
  // Only the decoder knows the photo's size, which cropping needs; without, the codecs make the right size by themselves.
  const picture = isPlain && options.longEdge !== null && typeOf(hosts.files, path) !== 'raw'
    ? await hosts.pictures.decode(path, { maxPixels: options.longEdge, orientation })
    : await loadFullResolution(hosts, path, orientation);
  try {
    return await withExif(hosts.files, path, picture, planned(picture, crop, options), options);
  } finally {
    picture.release();
  }
}

async function withExif(
  files: FileHost, path: string, picture: Picture, { crop, width, height }: ReturnType<typeof planned>, options: ExportOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false })!;
  context.imageSmoothingQuality = 'high';
  const image = await drawable(picture);
  const [x, y] = [crop.left * picture.width, crop.top * picture.height];
  const [w, h] = [CropRect.width(crop) * picture.width, CropRect.height(crop) * picture.height];
  // Not resized: whole pixels, or every one would be smoothed with its neighbours.
  const isWhole = Math.round(w) === width && Math.round(h) === height;
  if (isWhole) context.drawImage(image, -Math.round(x), -Math.round(y));
  else context.drawImage(image, x, y, w, h, 0, 0, width, height);
  image.close();
  const jpeg = await jpegOf(canvas, options.quality);
  const { size } = await files.stat(path);
  const source = new FileSource(size ?? 0, (at, length) => files.readRange(path, at, length));
  // A photo is worth more than what it says about itself.
  const exif = await ExifWriter.copied(source, { size: { width, height }, removeLocation: options.removeLocation }).catch(() => null);
  return exif ? ExifWriter.into(jpeg, exif) : jpeg;
}
