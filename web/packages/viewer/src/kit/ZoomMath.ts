import { clamp, Point2D, type Size2D } from './Geometry.ts';

/** How a photo sits in the viewer: its scale and where its centre is. */
export interface ZoomState {
  /** View points per image pixel. */
  readonly scale: number;
  /** The image centre's offset from the view centre, in points. */
  readonly offset: Point2D;
}

/**
 * A zoom any photo can take on: how far past fit, and which point of the photo (as fractions of its size, from its centre) is
 * in the middle of the view. Compare passes it from pane to pane.
 */
export interface SharedZoom {
  /** Scale over the fit scale (1 = fit). */
  readonly factor: number;
  readonly centre: Point2D;
}

export const SharedZoom = { fit: { factor: 1, centre: Point2D.zero } as SharedZoom };

/**
 * Fit, 1:1, zooming at a point and panning limits for one image in one view.
 *
 * Sizes are the full-resolution image in pixels and the view in points (CSS pixels); points are relative to the view centre.
 */
export class ZoomMath {
  /** The largest zoom, as a multiple of 1:1. */
  static readonly maxZoom = 8;

  readonly imageSize: Size2D;
  readonly viewSize: Size2D;
  /** Device pixels per point: `devicePixelRatio`, below 1 too (a browser zoomed out). */
  readonly backingScale: number;

  constructor(imageSize: Size2D, viewSize: Size2D, backingScale: number) {
    this.imageSize = imageSize;
    this.viewSize = viewSize;
    this.backingScale = backingScale > 0 ? backingScale : 1;
  }

  /** One image pixel per device pixel. */
  get oneToOneScale(): number {
    return 1 / this.backingScale;
  }

  /** The whole image in the view, never enlarged past 1:1. */
  get fitScale(): number {
    const { imageSize: image, viewSize: view } = this;
    if (!(image.width > 0 && image.height > 0 && view.width > 0 && view.height > 0)) return this.oneToOneScale;
    return Math.min(view.width / image.width, view.height / image.height, this.oneToOneScale);
  }

  get minScale(): number {
    return this.fitScale;
  }

  get maxScale(): number {
    return Math.max(this.oneToOneScale * ZoomMath.maxZoom, this.fitScale);
  }

  get fit(): ZoomState {
    return { scale: this.fitScale, offset: Point2D.zero };
  }

  isFit(state: ZoomState): boolean {
    return Math.abs(state.scale - this.fitScale) < this.fitScale * 1e-6;
  }

  /** Device pixels an image pixel takes up: the size to draw it at, and what tells whether a screen-size preview is enough. */
  devicePixelsPerImagePixel(state: ZoomState): number {
    return state.scale * this.backingScale;
  }

  /**
   * [state] with the scale in range and the image kept over the view: an edge never comes inside the view while the image is
   * larger than it, and a smaller image stays centred.
   */
  clamped(state: ZoomState): ZoomState {
    const scale = clamp(state.scale, this.minScale, this.maxScale);
    const axis = (offset: number, image: number, view: number) => {
      const slack = (image * scale - view) / 2;
      return slack <= 0 ? 0 : clamp(offset, -slack, slack);
    };
    return {
      scale,
      offset: {
        x: axis(state.offset.x, this.imageSize.width, this.viewSize.width),
        y: axis(state.offset.y, this.imageSize.height, this.viewSize.height),
      },
    };
  }

  /** [state] zoomed to [scale], keeping the image point under [anchor] (relative to the view centre) in place. */
  zoomed(state: ZoomState, scale: number, anchor: Point2D): ZoomState {
    const target = clamp(scale, this.minScale, this.maxScale);
    const ratio = target / state.scale;
    return this.clamped({
      scale: target,
      offset: { x: anchor.x - (anchor.x - state.offset.x) * ratio, y: anchor.y - (anchor.y - state.offset.y) * ratio },
    });
  }

  /** [state] moved by [delta] points. */
  panned(state: ZoomState, delta: Point2D): ZoomState {
    return this.clamped({ scale: state.scale, offset: { x: state.offset.x + delta.x, y: state.offset.y + delta.y } });
  }

  /** Fit ↔ 1:1, at [anchor] when zooming in. An image that fits at 1:1 already stays at fit. */
  toggled(state: ZoomState, anchor: Point2D): ZoomState {
    return this.isFit(state) ? this.zoomed(state, this.oneToOneScale, anchor) : this.fit;
  }

  /** [state] as a zoom other photos can take on. */
  shared({ scale, offset }: ZoomState): SharedZoom {
    const { width, height } = this.imageSize;
    if (!(width > 0 && height > 0 && scale > 0)) return SharedZoom.fit;
    return { factor: scale / this.fitScale, centre: { x: -offset.x / scale / width, y: -offset.y / scale / height } };
  }

  /** [shared] on this photo, within its limits. */
  state({ factor, centre }: SharedZoom): ZoomState {
    const scale = factor * this.fitScale;
    const { width, height } = this.imageSize;
    return this.clamped({ scale, offset: { x: -centre.x * width * scale, y: -centre.y * height * scale } });
  }
}
