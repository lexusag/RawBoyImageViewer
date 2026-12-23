import type { Picture, PictureHost, PictureRequest, ThumbnailRequest } from '../imaging/Pictures.ts';
import { commandsOf } from './commands.ts';
import { SharedBuffers, type SharedRef } from './SharedBuffers.ts';

const call = commandsOf('rawboy-host');

/** Photos decoded by Windows' own codecs in the app (`picture.rs` in `windows/crates/rawboy-host`). */
export class TauriPictures implements PictureHost {
  /** [shared]: the page's only one, made before the first picture is asked for. */
  constructor(private readonly shared: SharedBuffers) {}

  async decode(path: string, request: PictureRequest): Promise<Picture> {
    const { bytes, ...size } = await call<{ bytes: SharedRef } & Omit<Picture, 'pixels' | 'release'>>(
      'decode_picture', { path, request },
    );
    const buffer = await this.shared.take(bytes);
    return { ...size, pixels: new Uint8Array(buffer, 0, bytes.length), release: () => this.shared.release(buffer) };
  }

  async cachedThumbnail(key: string): Promise<Blob | null> {
    const jpeg = await call<ArrayBuffer>('cached_thumbnail', { key });
    return jpeg.byteLength > 0 ? blob(jpeg) : null;
  }

  async makeThumbnail(path: string, key: string, { system = false, ...request }: ThumbnailRequest): Promise<Blob> {
    return blob(await call<ArrayBuffer>('make_thumbnail', { path, key, request: { ...request, system } }));
  }

  async keepThumbnail(key: string, jpeg: Blob): Promise<void> {
    await call('keep_thumbnail', new Uint8Array(await jpeg.arrayBuffer()), { key });
  }

  thumbnailCacheSize(): Promise<number> {
    return call('thumbnail_cache_size');
  }

  limitThumbnailCache(bytes: number): Promise<void> {
    return call('limit_thumbnail_cache', { bytes: Math.max(0, Math.round(bytes)) });
  }

  clearThumbnailCache(): Promise<void> {
    return call('clear_thumbnail_cache');
  }
}

const blob = (jpeg: ArrayBuffer) => new Blob([jpeg], { type: 'image/jpeg' });
