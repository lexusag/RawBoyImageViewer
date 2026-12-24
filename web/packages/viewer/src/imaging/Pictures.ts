/** What to decode, and how: `PictureRequest` in `windows/crates/rawboy-host`. */
export interface PictureRequest {
  /** Where the picture is in the file, when it isn't all of it (a raw's embedded JPEG). */
  part?: { offset: number; length: number };
  /** The longest edge the result may have; it is never enlarged. Left out: every pixel. */
  maxPixels?: number;
  /** The EXIF orientation to show it in, 1 to 8: the photo's whole orientation. Left out: the file's own. */
  orientation?: number;
}

/** A decoded picture, upright. [release] it when it is no longer needed: it can take hundreds of MB. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  /** The size of the whole picture in the file, upright. */
  readonly fullWidth: number;
  readonly fullHeight: number;
  /** RGBA, 8 bits each, sRGB, premultiplied, without gaps between the rows; or something a canvas and WebGL take. */
  readonly pixels: Uint8Array<ArrayBuffer> | ImageBitmap;
  /** The camera's own small picture of a raw, which stands in for it: too small for the screen, but quick and as the camera saw it. */
  readonly standsIn?: boolean;
  /** Made from the raw itself, not a picture that was inside it. */
  readonly isDeveloped?: boolean;
  release(): void;
}

/** A part of a picture in fractions of it, from the top left. */
export interface Cut {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ThumbnailRequest extends PictureRequest {
  maxPixels: number;
  /** What to keep of it once it is upright. */
  crop?: Cut;
  /** The system's own thumbnail of the file, for videos and raws without a picture inside. [orientation] turns that. */
  system?: boolean;
}

/**
 * What decodes photos for the screens. Every method rejects with a `HostError`: `unsupported` when the system has no codec
 * for the file (HEIC on Windows needs an extension from the Store).
 */
export interface PictureHost {
  /** Downloads an online-only file. */
  decode(path: string, request: PictureRequest): Promise<Picture>;
  /** The thumbnail kept as [key], as JPEG; null when there is none. */
  cachedThumbnail(key: string): Promise<Blob | null>;
  /** Makes a thumbnail, as JPEG, and keeps it as [key], up to 64 hexadecimal digits in lower case. */
  makeThumbnail(path: string, key: string, request: ThumbnailRequest): Promise<Blob>;
  /** Keeps a thumbnail made elsewhere, a JPEG, as [key]. */
  keepThumbnail(key: string, jpeg: Blob): Promise<void>;

  /** The bytes that all kept thumbnails take. */
  thumbnailCacheSize(): Promise<number>;
  /** Keeps at most [bytes] of them from now on, the newest; without this, 1 GB. */
  limitThumbnailCache(bytes: number): Promise<void>;
  clearThumbnailCache(): Promise<void>;
}

/**
 * Develops raws, for hosts that can: every pixel of a raw, and raws without a large picture inside. It takes seconds and the
 * whole processor, so once `signal` is aborted nobody wants the picture any more: it should reject rather than begin.
 */
export interface RawDeveloper {
  /** The raw as shot, with its longest edge at most [maxPixels], in [orientation] (left out: its own). */
  develop(path: string, request: Omit<PictureRequest, 'part'>, signal?: AbortSignal): Promise<Picture>;
  /**
   * The same from a picture inside the raw that the host's codecs don't know (JPEG XL), when it has one larger than its
   * JPEG; null when it hasn't.
   */
  preview?(path: string, request: Omit<PictureRequest, 'part'> & { maxPixels: number }, signal?: AbortSignal): Promise<Picture | null>;
}
