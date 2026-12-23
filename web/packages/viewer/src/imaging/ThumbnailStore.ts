import { CropRect, LRUCache } from '../kit/index.ts';
import { embeddedPreview, partOf, typeOf, type ImagingHosts } from './ImageLoader.ts';
import { drawable, jpegOf } from './pictureCanvas.ts';
import type { Picture, ThumbnailRequest } from './Pictures.ts';
import { WorkGate } from './WorkGate.ts';

/** A photo as the folder's listing gives it, and what its sidecar says. */
export interface ThumbnailSource {
  path: string;
  /** Bytes, and milliseconds since 1970: with the path, they tell a changed file from the old one. */
  size: number | null;
  modified: number | null;
  onlineOnly: boolean;
  orientation?: number;
  crop?: CropRect;
}

/**
 * A small picture for the grid and the filmstrip: a URL for `<img>`. Use it at once: once an `<img>` has loaded it, the store
 * may drop it.
 */
export interface Thumbnail {
  readonly url: string;
}

/** RawBoy Browser's grid uses the smallest preview of at least 400 px. */
const MIN_EMBEDDED = 400;

/** The JPEG quality of those made here; the hosts have the same. */
const QUALITY = 0.85;

/** The JPEGs kept in memory: some thousands. */
const BUDGET = 128_000_000;

/**
 * Thumbnails for the grid and the filmstrip: from memory, else kept on disk by the host, else made from the file. Raws show
 * the camera's JPEG when it is at least 400 px.
 */
export class ThumbnailStore {
  readonly pixels: number;
  private readonly cache: LRUCache<string, Thumbnail>;
  private readonly inFlight = new Map<string, Promise<Thumbnail | null>>();
  private readonly gate: WorkGate;
  /** Raws are developed one at a time: each takes the whole computer, and hundreds of MB. */
  private readonly developing = new WorkGate(1);

  constructor(private readonly hosts: ImagingHosts, { pixels = 480, budget = BUDGET, atOnce = decodesAtOnce() } = {}) {
    this.pixels = pixels;
    this.cache = new LRUCache(budget, ({ url }) => URL.revokeObjectURL(url));
    this.gate = new WorkGate(atOnce);
  }

  /** The thumbnail if it is in memory. */
  cached(photo: ThumbnailSource): Thumbnail | null {
    return this.cache.value(this.describe(photo));
  }

  /**
   * The thumbnail of [photo]; null when there is none, or when [signal] was aborted before its turn came (a cell scrolled out
   * of view: it asks again when it comes back). An online-only photo has one only if it was made while the file was here.
   */
  async thumbnail(photo: ThumbnailSource, signal?: AbortSignal): Promise<Thumbnail | null> {
    const key = this.describe(photo);
    const here = () => this.cache.value(key) ?? this.inFlight.get(key);
    return here() ?? this.gate.run(async () => here() ?? this.load(key, photo), signal);
  }

  /** Frees everything in memory. */
  clear(): void {
    this.cache.removeAll();
  }

  private load(key: string, photo: ThumbnailSource): Promise<Thumbnail | null> {
    const load = this.find(key, photo)
      .then((jpeg) => {
        if (!jpeg) return null;
        const thumbnail = { url: URL.createObjectURL(jpeg) };
        this.cache.insert(key, thumbnail, jpeg.size);
        return thumbnail;
      })
      // A cell shows its placeholder; opening the photo says what is wrong with it.
      .catch(() => null)
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, load);
    return load;
  }

  private async find(key: string, photo: ThumbnailSource): Promise<Blob | null> {
    const { pictures } = this.hosts;
    const name = await hash(key);
    const kept = await pictures.cachedThumbnail(name);
    if (kept || photo.onlineOnly) return kept;
    let last: unknown;
    for await (const way of this.ways(photo)) {
      try {
        if (typeof way !== 'function') return await pictures.makeThumbnail(photo.path, name, way);
        const picture = await way();
        if (!picture) continue;
        const jpeg = await thumbnailOf(picture, photo.crop);
        await pictures.keepThumbnail(name, jpeg).catch(() => {});
        return jpeg;
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  /** How a thumbnail of [photo] could be made, best first: by the host, or from a picture the app has to make. */
  private async *ways({ path, size, orientation, crop }: ThumbnailSource): AsyncGenerator<ThumbnailRequest | (() => Promise<Picture | null>)> {
    const { raws } = this.hosts;
    const wanted = { maxPixels: this.pixels, orientation, crop };
    switch (typeOf(this.hosts.files, path)) {
      case 'raw': {
        const embedded = await embeddedPreview(this.hosts.files, path, size);
        const jpeg = embedded && { ...wanted, part: partOf(embedded.preview), orientation: orientation ?? embedded.orientation };
        const large = embedded && Math.max(embedded.preview.width, embedded.preview.height) >= MIN_EMBEDDED;
        if (jpeg && large) yield jpeg;
        const asked = { maxPixels: this.pixels, orientation };
        if (raws?.preview) yield () => raws.preview!(path, asked);
        // Windows shows it upright by itself, and knows nothing of sidecars.
        if (orientation === undefined) yield { ...wanted, system: true };
        if (raws) yield () => this.developing.run(() => raws.develop(path, asked));
        if (jpeg && !large) yield jpeg;
        break;
      }
      case 'video':
        yield { ...wanted, system: true };
        break;
      default:
        yield wanted;
    }
  }

  /** Everything the thumbnail depends on. The number is for how they are made: a new one leaves the old ones unread. */
  private describe({ path, size, modified, orientation, crop }: ThumbnailSource): string {
    const cut = crop ? [crop.left, crop.top, crop.right, crop.bottom].join() : '';
    return ['v1', path, size ?? -1, modified ?? -1, this.pixels, orientation ?? 0, cut].join('|');
  }
}

/** What [crop] keeps of [picture], as JPEG; frees the picture. */
async function thumbnailOf(picture: Picture, crop: CropRect = CropRect.full): Promise<Blob> {
  try {
    const { width, height } = picture;
    const bitmap = await drawable(picture);
    const [w, h] = [(crop.right - crop.left) * width, (crop.bottom - crop.top) * height].map((edge) => Math.max(1, Math.round(edge)));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d')!.drawImage(bitmap, -Math.round(crop.left * width), -Math.round(crop.top * height));
    bitmap.close();
    return new Blob([await jpegOf(canvas, QUALITY)], { type: 'image/jpeg' });
  } finally {
    picture.release();
  }
}

/** Enough to keep the processor busy, few enough that the photo being opened isn't kept waiting. */
function decodesAtOnce(): number {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 4;
  return Math.max(2, Math.min(8, Math.floor(cores / 2)));
}

/** 32 hexadecimal digits for [text]. */
async function hash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
