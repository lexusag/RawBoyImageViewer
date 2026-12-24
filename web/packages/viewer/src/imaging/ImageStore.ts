import { LRUCache } from '../kit/index.ts';
import { loadDeveloped, loadFull, loadPreview, type ImagingHosts, type LoadOptions } from './ImageLoader.ts';
import { LoadedImage } from './LoadedImage.ts';
import type { Picture } from './Pictures.ts';

/**
 * `full`: every pixel of the picture that `preview` shows, which for most raws is the camera's; `developed`: a raw developed as shot at screen size ("real preview");
 * `developedFull`: the same at full size.
 */
export type ImageKind = 'preview' | 'full' | 'developed' | 'developedFull';

/** One photo to load ahead; [orientation] is a sidecar's, left out when it sets none. */
export interface PrefetchItem {
  path: string;
  orientation?: number;
  /** Left out: `preview`. */
  kind?: ImageKind;
}

interface Load {
  path: string;
  /** How many wait for it. */
  callers: number;
  /** How many of them still want it; it is stopped when nobody does. */
  wanted: number;
  readonly stop: AbortController;
  /** It gives up on a raw that would have to be developed. */
  readonly isLight: boolean;
  image: Promise<LoadedImage>;
}

/** 1.5 GB of pictures; half of that on computers with less than 8 GB of memory. */
export const defaultBudget = (): number => {
  const memory = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8;
  return memory < 8 ? 750_000_000 : 1_500_000_000;
};

/** Three 4K previews and one 24 MP photo. */
const MIN_BUDGET = 200_000_000;

const cacheOf = (budget: number) => new LRUCache<string, LoadedImage>(budget, (image) => image.release());

/**
 * Loads and keeps screen-size previews and full-resolution images, and loads the neighbours of the current photo ahead of
 * time. Requests for the same image at the same time share one decode. Who gets an image has to [LoadedImage.release] it.
 */
export class ImageStore {
  private cache: LRUCache<string, LoadedImage>;
  private readonly inFlight = new Map<string, Load>();
  private prefetching = new AbortController();
  private pixels: number;

  /** [previewPixels] is the long edge previews are decoded to: the screen's, in device pixels. */
  constructor(private readonly hosts: ImagingHosts, { budget = defaultBudget(), previewPixels = 3840 } = {}) {
    this.cache = cacheOf(budget);
    this.pixels = previewPixels;
  }

  /** How many bytes of pictures it keeps. */
  get budget(): number {
    return this.cache.budget;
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

  /**
   * The image, from memory or decoded now, turned to [orientation] when a sidecar sets one. Rejects with a `HostError`. Abort
   * [signal] when it isn't wanted any more: it rejects if that saves work, but may still come, to be released as always.
   */
  image(path: string, kind: ImageKind, orientation?: number, signal?: AbortSignal): Promise<LoadedImage> {
    return this.request(path, kind, orientation, { signal });
  }

  private request(path: string, kind: ImageKind, orientation: number | undefined, { signal, mayDevelop = true }: LoadOptions): Promise<LoadedImage> {
    const key = keyOf(path, kind, orientation);
    const hit = this.cache.value(key);
    if (hit) return Promise.resolve(hit.retain());
    const running = this.inFlight.get(key);
    if (running) {
      running.callers++;
      leaveWith(running, signal);
      // It may end without a picture for reasons that aren't ours.
      const isOurs = !running.stop.signal.aborted && (!running.isLight || !mayDevelop);
      return isOurs ? running.image : running.image.catch(() => this.request(path, kind, orientation, { signal, mayDevelop }));
    }
    const stop = new AbortController();
    const load: Load = {
      path,
      callers: 1,
      wanted: 0,
      stop,
      isLight: !mayDevelop,
      image: this.load(path, kind, orientation, { signal: stop.signal, mayDevelop }).then((picture) => {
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
    leaveWith(load, signal);
    this.inFlight.set(key, load);
    return load.image;
  }

  /** Drops every picture of [path] (the file changed). */
  forget(path: string): void {
    for (const [key, load] of this.inFlight) if (load.path === path) this.inFlight.delete(key);
    this.cache.removeWhere((key) => key.endsWith(`|${path}`));
  }

  /**
   * Loads [items] in order, one at a time, in place of any earlier prefetch, which stops (none: only that). What can't be
   * loaded is passed over. Only the first raw is developed if it has to be: more would keep the computer busy for many seconds.
   */
  async prefetch(items: readonly PrefetchItem[]): Promise<void> {
    this.prefetching.abort();
    const { signal } = (this.prefetching = new AbortController());
    for (const [i, { path, orientation, kind = 'preview' }] of items.entries()) {
      if (signal.aborted) return;
      await this.request(path, kind, orientation, { signal, mayDevelop: i === 0 }).then((image) => image.release(), () => {});
    }
  }

  /** Frees everything. */
  clear(): void {
    this.prefetching.abort();
    this.inFlight.clear();
    this.cache.removeAll();
  }

  /** Memory is short: frees everything and keeps half as much from now on, but enough for a photo and its neighbours. */
  saveMemory(): void {
    this.clear();
    this.cache = cacheOf(Math.min(this.cache.budget, Math.max(this.cache.budget / 2, MIN_BUDGET)));
  }

  /** Whether [load] was still wanted for later. */
  private finish(key: string, load: Load): boolean {
    return this.inFlight.get(key) === load && this.inFlight.delete(key);
  }

  private load(path: string, kind: ImageKind, orientation: number | undefined, options: LoadOptions): Promise<Picture> {
    const maxPixels = this.pixels;
    switch (kind) {
      case 'preview': return loadPreview(this.hosts, path, { maxPixels, orientation }, options);
      case 'full': return loadFull(this.hosts, path, orientation, options);
      case 'developed': return loadDeveloped(this.hosts, path, { maxPixels, orientation }, options);
      case 'developedFull': return loadDeveloped(this.hosts, path, { orientation }, options);
    }
  }
}

/** Somebody wants [load] until [signal] is aborted. */
function leaveWith(load: Load, signal: AbortSignal | undefined): void {
  load.wanted++;
  const leave = () => {
    load.wanted--;
    if (load.wanted === 0) load.stop.abort();
  };
  if (signal?.aborted) leave();
  else signal?.addEventListener('abort', leave, { once: true });
}

/** The path is last: whatever it has in it, it can't be taken for the rest. */
const keyOf = (path: string, kind: ImageKind, orientation?: number) => `${kind}|${orientation ?? ''}|${path}`;
