import type { Size2D } from '../kit/index.ts';
import type { Picture } from './Pictures.ts';

/**
 * A decoded photo, ready to show. Its memory isn't JavaScript's, so it is freed by hand, when everybody who [retain]ed it has
 * [release]d it. `ImageStore` gives images already retained for whoever asked, and holds the ones it keeps itself, so a
 * photo on screen survives being dropped from the store.
 */
export class LoadedImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Picture['pixels'];
  /** The photo's full size in pixels, upright, whatever size this is. */
  readonly fullSize: Size2D;
  /** This has every pixel of the photo (1:1 shows real pixels, not an enlarged preview). */
  readonly isFullResolution: boolean;
  /** `Picture.standsIn`. */
  readonly standsIn: boolean;
  /** `Picture.isDeveloped`. */
  readonly isDeveloped: boolean;
  private holders = 0;

  constructor(private readonly picture: Picture) {
    this.width = picture.width;
    this.height = picture.height;
    this.pixels = picture.pixels;
    this.fullSize = { width: picture.fullWidth, height: picture.fullHeight };
    this.isFullResolution = Math.max(picture.width, picture.height) >= Math.max(picture.fullWidth, picture.fullHeight);
    this.standsIn = picture.standsIn ?? false;
    this.isDeveloped = picture.isDeveloped ?? false;
  }

  /** The bytes it takes. */
  get cost(): number {
    return this.width * this.height * 4;
  }

  retain(): this {
    this.holders++;
    return this;
  }

  release(): void {
    this.holders--;
    if (this.holders === 0) this.picture.release();
    if (this.holders < 0) throw new Error('Released more often than retained');
  }
}
