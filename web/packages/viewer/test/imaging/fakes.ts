import { MemoryFileHost } from '../../src/host/index.ts';
import type { Picture, PictureHost, PictureRequest, RawDeveloper, ThumbnailRequest } from '../../src/imaging/index.ts';
import { HostError } from '../../src/host/HostError.ts';

/** Says what it was asked for, and answers when told to: 100 × 50 pictures of photos of [size]. */
export class FakePictures implements PictureHost, RawDeveloper {
  readonly asked: { path: string; request: PictureRequest & { developed?: true } }[] = [];
  readonly made: { path: string; key: string; request: ThumbnailRequest }[] = [];
  readonly kept = new Map<string, Blob>();
  /** Pictures that were given and not freed yet. */
  alive = 0;
  /** Set to hold every answer back until it resolves. */
  hold: Promise<void> = Promise.resolve();
  /** Paths and requests that fail. */
  fails: (path: string, request: PictureRequest & { system?: boolean }) => boolean = () => false;
  size = { width: 100, height: 50 };

  async decode(path: string, request: PictureRequest): Promise<Picture> {
    this.asked.push({ path, request });
    await this.hold;
    if (this.fails(path, request)) throw new HostError('unsupported', path);
    this.alive++;
    let released = false;
    const { width, height } = this.size;
    return {
      width: 100, height: 50, fullWidth: width, fullHeight: height, pixels: new Uint8Array(4),
      release: () => {
        if (released) throw new Error('Freed twice');
        released = true;
        this.alive--;
      },
    };
  }

  develop(path: string, request: PictureRequest): Promise<Picture> {
    return this.decode(path, { ...request, developed: true } as PictureRequest);
  }

  async cachedThumbnail(key: string): Promise<Blob | null> {
    return this.kept.get(key) ?? null;
  }

  async makeThumbnail(path: string, key: string, request: ThumbnailRequest): Promise<Blob> {
    this.made.push({ path, key, request });
    await this.hold;
    if (this.fails(path, request)) throw new HostError('unsupported', path);
    const jpeg = new Blob([path]);
    this.kept.set(key, jpeg);
    return jpeg;
  }

  async keepThumbnail(key: string, jpeg: Blob): Promise<void> {
    this.kept.set(key, jpeg);
  }

  thumbnailCacheSize = async () => 0;
  limitThumbnailCache = async () => {};
  clearThumbnailCache = async () => {};
}

export const memoryHosts = () => ({ files: new MemoryFileHost({ windows: true }), pictures: new FakePictures() });

/** A RAF whose embedded JPEG says it is [width] × [height]: only its markers are there. */
export function raf(width: number, height: number, orientation = 0): Uint8Array<ArrayBuffer> {
  const exif = orientation === 0 ? [] : [
    0xff, 0xe1, 0, 34, ...new TextEncoder().encode('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0,
    orientation, 0, 0, 0, 0, 0, 0,
  ];
  const jpeg = [
    0xff, 0xd8, ...exif, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9,
  ];
  const file = new Uint8Array(100 + jpeg.length);
  file.set(new TextEncoder().encode('FUJIFILMCCD-RAW '));
  new DataView(file.buffer).setUint32(84, 100);
  new DataView(file.buffer).setUint32(88, jpeg.length);
  file.set(jpeg, 100);
  return file;
}
