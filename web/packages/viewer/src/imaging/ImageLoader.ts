import type { FileHost } from '../host/FileHost.ts';
import { HostError } from '../host/HostError.ts';
import { EmbeddedPreviews, FileSource, ifdNumbers, ifdValue, Orientation, photoIfds, PhotoFileType, type EmbeddedPreview, type Ifd, type Size2D } from '../kit/index.ts';
import type { Picture, PictureHost, PictureRequest, RawDeveloper } from './Pictures.ts';

/** What reading photos takes; [raws] only where the app can develop them. */
export interface ImagingHosts {
  files: FileHost;
  pictures: PictureHost;
  raws?: RawDeveloper;
}

/**
 * A raw's embedded preview is good enough for the screen once its long edge reaches this (RawBoy Browser's rule: the viewer
 * takes the smallest preview of at least 2560 px).
 */
export const MIN_EMBEDDED_PREVIEW = 2560;

/**
 * From here on the camera's JPEG stands in for the raw where that would have to be developed: a little soft on a large screen,
 * but there at once. Zooming in develops the raw.
 */
const MIN_STAND_IN = 1024;

/** How a photo is loaded: developing it can be left out (it rejects then), or be stopped by [signal]. */
export interface LoadOptions {
  signal?: AbortSignal;
  mayDevelop?: boolean;
}

/** The host's developer, unless nobody wants it to start. */
function developer({ raws }: ImagingHosts, { signal, mayDevelop = true }: LoadOptions): RawDeveloper | undefined {
  signal?.throwIfAborted();
  if (raws && !mayDevelop) throw new HostError('unsupported', 'It would have to be developed');
  return raws;
}

/** The raw at [path] from [raws], marked as such. */
async function develop(raws: RawDeveloper, path: string, request: Omit<PictureRequest, 'part'>, signal?: AbortSignal): Promise<Picture> {
  const picture = await raws.develop(path, request, signal);
  const { width, height, fullWidth, fullHeight, pixels } = picture;
  return { width, height, fullWidth, fullHeight, pixels, isDeveloped: true, release: () => picture.release() };
}

/** The largest JPEG in the raw at [path], and the orientation to show it in; [size] in bytes saves asking for it. */
export async function embeddedPreview(files: FileHost, path: string, size?: number | null) {
  const bytes = size ?? (await files.stat(path)).size ?? 0;
  const preview = await EmbeddedPreviews.find(new FileSource(bytes, (start, length) => files.readRange(path, start, length)));
  return preview && { preview, orientation: orientationOf(preview) };
}

/** The JPEG's own orientation wins over the raw's (Fujifilm's carries one). */
const orientationOf = ({ jpegOrientation, rawOrientation }: EmbeddedPreview) => jpegOrientation || rawOrientation || 1;

/** The part of a raw that is its [preview]. */
export const partOf = ({ offset, length }: EmbeddedPreview) => ({ offset, length });

/** The size of the raw at [path] as shown in [orientation], from its EXIF; null where that doesn't say. */
async function sizeInExif(files: FileHost, path: string, orientation: number): Promise<Size2D | null> {
  const source = new FileSource((await files.stat(path)).size ?? 0, (start, length) => files.readRange(path, start, length));
  const { exif } = await photoIfds(source);
  const number = async (ifd: Ifd | null, tag: number) => {
    const value = await ifdValue(source, ifd, tag);
    return (value && ifdNumbers(value, ifd!.le)[0]) ?? 0;
  };
  const [width, height] = [await number(exif, PIXEL_X_DIMENSION), await number(exif, PIXEL_Y_DIMENSION)];
  if (width === 0 || height === 0) return null;
  return Orientation.isQuarterTurned(Orientation.fromExif(orientation)) ? { width: height, height: width } : { width, height };
}

const PIXEL_X_DIMENSION = 0xa002;
const PIXEL_Y_DIMENSION = 0xa003;

/**
 * A photo at screen size: its longest edge is at most [maxPixels]. Raws show the camera's JPEG where it is large enough, or
 * a picture inside that only the app can decode, or a smaller JPEG; others are developed, or show whatever picture they have.
 */
export async function loadPreview(
  hosts: ImagingHosts, path: string, { maxPixels, orientation }: { maxPixels: number; orientation?: number }, options: LoadOptions = {},
): Promise<Picture> {
  const { files, pictures } = hosts;
  if (typeOf(files, path) !== 'raw') return pictures.decode(path, { maxPixels, orientation });
  const embedded = await embeddedPreview(files, path);
  const showEmbedded = (e: NonNullable<typeof embedded>) =>
    pictures.decode(path, { part: partOf(e.preview), maxPixels, orientation: orientation ?? e.orientation });
  const edge = embedded ? Math.max(embedded.preview.width, embedded.preview.height) : 0;
  if (embedded && edge >= Math.min(maxPixels, MIN_EMBEDDED_PREVIEW)) return showEmbedded(embedded);
  if (hosts.raws) {
    const { signal } = options;
    const own = await hosts.raws.preview?.(path, { maxPixels, orientation }, signal).catch(() => null);
    if (own && Math.max(own.fullWidth, own.fullHeight) >= Math.min(maxPixels, MIN_EMBEDDED_PREVIEW)) return own;
    own?.release();
    if (embedded && edge >= MIN_STAND_IN) {
      const size = await sizeInExif(files, path, orientation ?? embedded.orientation).catch(() => null);
      // Without the raw's size, zooming in would end at the JPEG's.
      if (size && Math.max(size.width, size.height) > edge) {
        const picture = await showEmbedded(embedded);
        const { width, height, pixels } = picture;
        return { width, height, pixels, fullWidth: size.width, fullHeight: size.height, standsIn: true, release: () => picture.release() };
      }
    }
    const raws = developer(hosts, options)!;
    try {
      return await develop(raws, path, { maxPixels, orientation }, signal);
    } catch (e) {
      // A small picture is better than none.
      if (!embedded || signal?.aborted) throw e;
    }
  }
  if (embedded) return showEmbedded(embedded);
  throw noPicture(path);
}

/** Every pixel of the photo, upright. Slow for raws; where nothing develops them, it is the camera's JPEG at full size. */
export async function loadFullResolution(hosts: ImagingHosts, path: string, orientation?: number, options: LoadOptions = {}): Promise<Picture> {
  const { files, pictures } = hosts;
  if (typeOf(files, path) !== 'raw') return pictures.decode(path, { orientation });
  const raws = developer(hosts, options);
  if (raws) return develop(raws, path, { orientation }, options.signal);
  const embedded = await embeddedPreview(files, path);
  if (!embedded) throw noPicture(path);
  return pictures.decode(path, { part: partOf(embedded.preview), orientation: orientation ?? embedded.orientation });
}

/** The raw at [path] as shot. */
export async function loadDeveloped(
  hosts: ImagingHosts, path: string, request: Omit<PictureRequest, 'part'>, options: LoadOptions = {},
): Promise<Picture> {
  const raws = developer(hosts, options);
  if (!raws) throw new HostError('unsupported', 'Nothing here develops raws');
  return develop(raws, path, request, options.signal);
}

/**
 * Every pixel of what [loadPreview] shows, for zooming in: a large enough JPEG of the camera's stays the camera's, which takes
 * a moment where developing takes seconds, and doesn't change the colours. Only other raws are developed.
 */
export async function loadFull(hosts: ImagingHosts, path: string, orientation?: number, options: LoadOptions = {}): Promise<Picture> {
  const { files, pictures, raws } = hosts;
  if (raws && typeOf(files, path) === 'raw') {
    const embedded = await embeddedPreview(files, path);
    if (embedded && Math.max(embedded.preview.width, embedded.preview.height) >= MIN_EMBEDDED_PREVIEW) {
      return pictures.decode(path, { part: partOf(embedded.preview), orientation: orientation ?? embedded.orientation });
    }
  }
  return loadFullResolution(hosts, path, orientation, options);
}

export const typeOf = (files: FileHost, path: string) => PhotoFileType.of(files.paths.name(path));

const noPicture = (path: string) => new HostError('unsupported', `There is no picture in ${path} that can be shown`);
