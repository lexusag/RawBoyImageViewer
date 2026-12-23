import type { FileHost } from '../host/FileHost.ts';
import { HostError } from '../host/HostError.ts';
import { EmbeddedPreviews, FileSource, PhotoFileType, type EmbeddedPreview } from '../kit/index.ts';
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

/**
 * A photo at screen size: its longest edge is at most [maxPixels]. Raws show the camera's JPEG where it is large enough, or
 * a picture inside that only the app can decode; others are developed, or show whatever picture they have.
 */
export async function loadPreview(
  hosts: ImagingHosts, path: string, { maxPixels, orientation }: { maxPixels: number; orientation?: number },
): Promise<Picture> {
  const { files, pictures, raws } = hosts;
  if (typeOf(files, path) !== 'raw') return pictures.decode(path, { maxPixels, orientation });
  const embedded = await embeddedPreview(files, path);
  const showEmbedded = (e: NonNullable<typeof embedded>) =>
    pictures.decode(path, { part: partOf(e.preview), maxPixels, orientation: orientation ?? e.orientation });
  if (embedded && Math.max(embedded.preview.width, embedded.preview.height) >= Math.min(maxPixels, MIN_EMBEDDED_PREVIEW)) {
    return showEmbedded(embedded);
  }
  if (raws) {
    const own = await raws.preview?.(path, { maxPixels, orientation }).catch(() => null);
    if (own && Math.max(own.fullWidth, own.fullHeight) >= Math.min(maxPixels, MIN_EMBEDDED_PREVIEW)) return own;
    own?.release();
    try {
      return await raws.develop(path, { maxPixels, orientation });
    } catch (e) {
      // A small picture is better than none.
      if (!embedded) throw e;
    }
  }
  if (embedded) return showEmbedded(embedded);
  throw noPicture(path);
}

/** Every pixel of the photo, upright. Slow for raws; where nothing develops them, it is the camera's JPEG at full size. */
export async function loadFullResolution(
  { files, pictures, raws }: ImagingHosts, path: string, orientation?: number,
): Promise<Picture> {
  if (typeOf(files, path) !== 'raw') return pictures.decode(path, { orientation });
  if (raws) return raws.develop(path, { orientation });
  const embedded = await embeddedPreview(files, path);
  if (!embedded) throw noPicture(path);
  return pictures.decode(path, { part: partOf(embedded.preview), orientation: orientation ?? embedded.orientation });
}

/** The raw at [path] as shot. */
export async function loadDeveloped({ raws }: ImagingHosts, path: string, request: Omit<PictureRequest, 'part'>): Promise<Picture> {
  if (!raws) throw new HostError('unsupported', 'Nothing here develops raws');
  return raws.develop(path, request);
}

export const typeOf = (files: FileHost, path: string) => PhotoFileType.of(files.paths.name(path));

const noPicture = (path: string) => new HostError('unsupported', `There is no picture in ${path} that can be shown`);
