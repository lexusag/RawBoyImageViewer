import { CropAspect, CropMath, CropRect, type CropHandle, type Point2D, type Size2D } from '../../kit/index.ts';
import { Observable } from '../Observable.ts';

/** The crop being drawn over the whole photo, for the frame and the tool's bar. */
export class CropTool extends Observable {
  crop: CropRect;
  aspect: CropAspect;
  portrait: boolean;
  /** The turned photo's size in pixels: aspect ratios are in pixels. */
  frame: Size2D;
  /** A quarter turn in the tool: the photo shows turned at once, and the turn is kept with the crop or not at all. */
  onTurn?: (clockwise: boolean) => void;

  constructor(crop: CropRect, frame: Size2D) {
    super();
    this.crop = crop;
    this.frame = frame;
    this.portrait = frame.height > frame.width;
    // A new crop starts at the photo's own proportions; one that is there is left as it is.
    this.aspect = CropRect.isFull(crop) ? 'original' : 'free';
  }

  get ratio(): number | null {
    return CropAspect.ratio(this.aspect, this.frame, this.portrait);
  }

  setAspect(aspect: CropAspect): void {
    this.aspect = aspect;
    this.reshape();
  }

  setPortrait(portrait: boolean): void {
    this.portrait = portrait;
    this.reshape();
  }

  /** The crop turns with the photo, as in RawBoy: 3:2 becomes 2:3 over the same part of it. */
  turn(clockwise: boolean): void {
    this.frame = { width: this.frame.height, height: this.frame.width };
    this.crop = CropMath.rotate(this.crop, clockwise ? 1 : -1);
    this.portrait = !this.portrait;
    this.onTurn?.(clockwise);
    this.changed();
  }

  reset(): void {
    this.aspect = 'original';
    this.crop = CropRect.full;
    this.changed();
  }

  /** The crop is [start] with its [handle] moved by [delta], in fractions of the photo. */
  drag(start: CropRect, handle: CropHandle, delta: Point2D): void {
    this.crop = CropMath.drag(start, handle, delta, this.ratio, this.frame);
    this.changed();
  }

  private reshape(): void {
    this.crop = CropMath.withAspect(this.crop, this.ratio, this.frame);
    this.changed();
  }
}
