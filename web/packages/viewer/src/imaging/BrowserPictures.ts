import type { FileHost } from '../host/FileHost.ts';
import { HostError } from '../host/HostError.ts';
import { BytesSource, EmbeddedPreviews, Orientation } from '../kit/index.ts';
import type { Cut, Picture, PictureHost, PictureRequest, ThumbnailRequest } from './Pictures.ts';

/**
 * Photos decoded by the browser itself: for pages without a host that does it, and for tests. Slower than a host's codecs (a
 * JPEG is always decoded whole), only for what the browser can open, and thumbnails last as long as the page.
 */
export class BrowserPictures implements PictureHost {
  private readonly thumbnails = new Map<string, Blob>();

  constructor(private readonly files: FileHost) {}

  async decode(path: string, request: PictureRequest): Promise<Picture> {
    const { part, maxPixels = Infinity } = request;
    const bytes = part ? await this.files.readRange(path, part.offset, part.length) : await this.files.readFile(path);
    // The browser turns it as the file says; what is left to do is from there to what was asked for.
    const own = (await EmbeddedPreviews.jpegOrientation(new BytesSource(bytes))) || 1;
    const turn = Orientation.delta(own, request.orientation ?? own);
    let stored: ImageBitmap;
    try {
      stored = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
    } catch {
      throw new HostError('unsupported', `The browser can't open ${path}`);
    }
    const [fullWidth, fullHeight] = Orientation.isQuarterTurned(turn) ? [stored.height, stored.width] : [stored.width, stored.height];
    const scale = Math.min(1, maxPixels / Math.max(stored.width, stored.height));
    const [width, height] = [fullWidth, fullHeight].map((edge) => Math.max(1, Math.round(edge * scale)));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.translate(width / 2, height / 2);
    context.rotate((turn.quarterTurns * Math.PI) / 2);
    if (turn.mirrored) context.scale(-1, 1);
    const [w, h] = Orientation.isQuarterTurned(turn) ? [height, width] : [width, height];
    context.drawImage(stored, -w / 2, -h / 2, w, h);
    stored.close();
    const pixels = canvas.transferToImageBitmap();
    return { width, height, fullWidth, fullHeight, pixels, release: () => pixels.close() };
  }

  async cachedThumbnail(key: string): Promise<Blob | null> {
    return this.thumbnails.get(key) ?? null;
  }

  async makeThumbnail(path: string, key: string, { crop, system, ...request }: ThumbnailRequest): Promise<Blob> {
    if (system) throw new HostError('unsupported', 'A browser has no thumbnails of its own');
    const picture = await this.decode(path, request);
    const { left, top, right, bottom } = crop ?? WHOLE;
    const [width, height] = [(right - left) * picture.width, (bottom - top) * picture.height].map((edge) => Math.max(1, Math.round(edge)));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.drawImage(picture.pixels as ImageBitmap, -Math.round(left * picture.width), -Math.round(top * picture.height));
    picture.release();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    this.thumbnails.set(key, jpeg);
    return jpeg;
  }

  async keepThumbnail(key: string, jpeg: Blob): Promise<void> {
    this.thumbnails.set(key, jpeg);
  }

  async thumbnailCacheSize(): Promise<number> {
    return [...this.thumbnails.values()].reduce((sum, jpeg) => sum + jpeg.size, 0);
  }

  async limitThumbnailCache(bytes: number): Promise<void> {
    let size = await this.thumbnailCacheSize();
    for (const [key, jpeg] of this.thumbnails) {
      if (size <= bytes) break;
      this.thumbnails.delete(key);
      size -= jpeg.size;
    }
  }

  async clearThumbnailCache(): Promise<void> {
    this.thumbnails.clear();
  }
}

const WHOLE: Cut = { left: 0, top: 0, right: 1, bottom: 1 };
