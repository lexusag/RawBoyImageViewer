import { LRUCache } from '../kit/index.ts';
import { loadDeveloped, loadFullResolution, loadPreview, type ImagingHosts } from './ImageLoader.ts';
import { LoadedImage } from './LoadedImage.ts';
import type { Picture } from './Pictures.ts';

/** `developed`: a raw developed as shot at screen size ("real preview"); `developedFull`: the same at full size. */
export type ImageKind = 'preview' | 'full' | 'developed' | 'developedFull';

/** One photo to load ahead; [orientation] is a sidecar's, left out when it sets none. */
export interface PrefetchItem {
  path: string;
  orientation?: number;
}

interface Load {
  path: string;
  /** How many wait for it. */
  callers: number;
  image: Promise<LoadedImage>;
}

/** 1.5 GB of pictures; half of that on computers with less than 8 GB of memory. */
export const defaultBudget = (): number => {
  const memory = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8;
  return memory < 8 ? 750_000_000 : 1_500_000_000;
};

/**
 * Loads and keeps screen-size previews and full-resolution images, and loads the neighbours of the current photo ahead of
 * time. Requests for the same image at the same time share one decode. Who gets an image has to [LoadedImage.release] it.
 */
export class ImageStore {
  private readonly cache: LRUCache<string, LoadedImage>;
  private readonly inFlight = new Map<string, Load>();
  private prefetching = 0;
  private pixels: number;

  /** [previewPixels] is the long edge previews are decoded to: the screen's, in device pixels. */
  constructor(private readonly hosts: ImagingHosts, { budget = defaultBudget(), previewPixels = 3840 } = {}) {
    this.cache = new LRUCache(budget, (image) => image.release());
    this.pixels = previewPixels;
  }

  get previewPixels(): number {
    return this.pixels;
  }

  /** Changes the preview size (another screen); previews of another size are dropped, also those still being decoded. */
  setPreviewPixels(pixels: number): void {
    if (pixels === this.pixels) return;
    this.pixels = pixels;
    this.inFlight.clear();
    this.cache.removeAll();
  }

  /** The image if it is here already. */
  cached(path: string, kind: ImageKind, orientation?: number): LoadedImage | null {
    return this.cache.value(keyOf(path, kind, orientation))?.retain() ?? null;
  }

  /** The image, from memory or decoded now, turned to [orientation] when a sidecar sets one. Rejects with a `HostError`. */
  image(path: string, kind: ImageKind, orientation?: number): Promise<LoadedImage> {
    const key = keyOf(path, kind, orientation);
    const hit = this.cache.value(key);
    if (hit) return Promise.resolve(hit.retain());
    const running = this.inFlight.get(key);
    if (running) {
      running.callers++;
      return running.image;
    }
    const load: Load = {
      path,
      callers: 1,
      image: this.load(path, kind, orientation).then((picture) => {
        // Everybody's hold at once, before anything can drop it from the cache again.
        const image = new LoadedImage(picture);
        for (let i = 0; i < load.callers; i++) image.retain();
        // Forgotten meanwhile (the file or the screen changed): those who wait get it, but nobody after them.
        if (this.finish(key, load)) this.cache.insert(key, image.retain(), image.cost);
        return image;
      }, (error: unknown) => {
        this.finish(key, load);
        throw error;
      }),
    };
    this.inFlight.set(key, load);
    return load.image;
  }

  /** Drops every picture of [path] (the file changed). */
  forget(path: string): void {
    for (const [key, load] of this.inFlight) if (load.path === path) this.inFlight.delete(key);
    this.cache.removeWhere((key) => key.endsWith(`|${path}`));
  }

  /** Loads [items] in order, one at a time, in place of any earlier prefetch. What can't be loaded is passed over. */
  async prefetch(items: readonly PrefetchItem[], kind: ImageKind = 'preview'): Promise<void> {
    const mine = ++this.prefetching;
    for (const { path, orientation } of items) {
      if (mine !== this.prefetching) return;
      await this.image(path, kind, orientation).then((image) => image.release(), () => {});
    }
  }

  /** Frees everything. */
  clear(): void {
    this.prefetching++;
    this.inFlight.clear();
    this.cache.removeAll();
  }

  /** Whether [load] was still wanted for later. */
  private finish(key: string, load: Load): boolean {
    return this.inFlight.get(key) === load && this.inFlight.delete(key);
  }

  private load(path: string, kind: ImageKind, orientation?: number): Promise<Picture> {
    const maxPixels = this.pixels;
    switch (kind) {
      case 'preview': return loadPreview(this.hosts, path, { maxPixels, orientation });
      case 'full': return loadFullResolution(this.hosts, path, orientation);
      case 'developed': return loadDeveloped(this.hosts, path, { maxPixels, orientation });
      case 'developedFull': return loadDeveloped(this.hosts, path, { orientation });
    }
  }
}

/** The path is last: whatever it has in it, it can't be taken for the rest. */
const keyOf = (path: string, kind: ImageKind, orientation?: number) => `${kind}|${orientation ?? ''}|${path}`;
