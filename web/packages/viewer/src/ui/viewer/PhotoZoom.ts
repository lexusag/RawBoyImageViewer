import { CropRect, Point2D, Rect2D, ZoomMath, SharedZoom, type Size2D, type ZoomState } from '../../kit/index.ts';

/** One wheel step, and one press of + or −. */
export const ZOOM_STEP = 1.25;

/** What zooming looks like to whoever draws or steers it: the photo's size, its place, and what may be done with it. */
export class PhotoZoom {
  /** The photo was moved, resized, or is another one. */
  onChange?: () => void;
  /** The person changed the zoom: "Fit" or "100%", to show for a moment. */
  onLabel?: (label: string) => void;
  /** The person zoomed or moved the photo; not told of [apply]. */
  onMoved?: () => void;

  private photo: { size: Size2D; crop: CropRect } | null = null;
  private zone: Rect2D = { x: 0, y: 0, width: 0, height: 0 };
  private density = 1;
  private zoom: ZoomState = { scale: 1, offset: Point2D.zero };
  private fitted = true;

  /** The photo stays fitted through changes of the window and the panels. */
  get isFit(): boolean {
    return this.fitted;
  }

  /** The part of the canvas the photo may use, in CSS pixels; pinned panels have the rest. */
  get area(): Rect2D {
    return this.zone;
  }

  /** The part of the photo that is shown. */
  get crop(): CropRect {
    return this.photo?.crop ?? CropRect.full;
  }

  /** Device pixels an image pixel takes; 0 while there is nothing to show, or nowhere. */
  get devicePixels(): number {
    return this.math ? this.zoom.scale * this.density : 0;
  }

  /** Where the shown part of the photo is, in device pixels of the canvas; null without a photo or a canvas. */
  get frame(): Rect2D | null {
    const math = this.math;
    if (!math) return null;
    const { scale, offset } = this.zoom;
    const { width, height } = math.imageSize;
    const [centreX, centreY] = [this.zone.x + this.zone.width / 2 + offset.x, this.zone.y + this.zone.height / 2 + offset.y];
    const d = this.density;
    // Whole pixels, or the picture made for the fit size would be blurred again.
    const [w, h] = [Math.max(1, Math.round(width * scale * d)), Math.max(1, Math.round(height * scale * d))];
    return { x: Math.round(centreX * d - w / 2), y: Math.round(centreY * d - h / 2), width: w, height: h };
  }

  /** The same in CSS pixels. */
  get place(): Rect2D | null {
    const { frame, density } = this;
    return frame && { x: frame.x / density, y: frame.y / density, width: frame.width / density, height: frame.height / density };
  }

  /**
   * Another photo, [size] large in full, of which [crop] is shown; null for none. It starts at fit, unless [keep]: a better
   * picture of the photo that is already there.
   */
  setPhoto(size: Size2D | null, crop: CropRect = CropRect.full, keep = false): void {
    const shared = keep && !this.fitted ? this.shared : null;
    this.photo = size && { size, crop };
    const math = this.math;
    if (math) this.set(shared ? math.state(shared) : math.fit);
    else this.fitted = true;
    this.onChange?.();
  }

  /** The canvas or the panels beside the photo changed. */
  setArea(area: Rect2D, density: number): void {
    const { zone } = this;
    const same = area.x === zone.x && area.y === zone.y && area.width === zone.width && area.height === zone.height;
    if (same && density === this.density) return;
    this.zone = area;
    this.density = density;
    const math = this.math;
    if (math) this.set(this.fitted ? math.fit : math.clamped(this.zoom));
    this.onChange?.();
  }

  /** Fit ↔ 1:1, at [at] (in the canvas) or the middle. */
  toggle(at?: Point2D): void {
    this.change((math) => math.toggled(this.zoom, this.anchor(at)), true);
  }

  /** Zooms by [factor], with the point of the photo at [at] staying there; out as far as fit. */
  by(factor: number, at?: Point2D): void {
    this.change((math) => math.zoomed(this.zoom, this.zoom.scale * factor, this.anchor(at)), true);
  }

  toOneToOne(at: Point2D): void {
    this.change((math) => math.zoomed(this.zoom, math.oneToOneScale, this.anchor(at)), true);
  }

  toFit(): void {
    this.change((math) => math.fit, false);
  }

  pan(delta: Point2D): void {
    this.change((math) => math.panned(this.zoom, delta), false);
  }

  private get math(): ZoomMath | null {
    const { photo, zone } = this;
    if (!photo || !(zone.width > 0 && zone.height > 0)) return null;
    const { size, crop } = photo;
    const shown = { width: size.width * CropRect.width(crop), height: size.height * CropRect.height(crop) };
    return new ZoomMath(shown, zone, this.density);
  }

  /** The zoom as other photos can take it over: over fit, and at which part of the photo. */
  get shared(): SharedZoom {
    return this.math && !this.fitted ? this.math.shared(this.zoom) : SharedZoom.fit;
  }

  /** Takes over another photo's zoom. */
  apply(shared: SharedZoom): void {
    const { math } = this;
    if (!math) return;
    this.set(math.state(shared));
    this.onChange?.();
  }

  private anchor(at?: Point2D): Point2D {
    if (!at) return Point2D.zero;
    return { x: at.x - this.zone.x - this.zone.width / 2, y: at.y - this.zone.y - this.zone.height / 2 };
  }

  private set(state: ZoomState): void {
    this.zoom = state;
    this.fitted = this.math!.isFit(state);
  }

  private change(to: (math: ZoomMath) => ZoomState, say: boolean): void {
    const math = this.math;
    if (!math) return;
    this.set(to(math));
    if (say) this.onLabel?.(this.fitted ? 'Fit' : `${Math.round(this.devicePixels * 100)}%`);
    this.onChange?.();
    this.onMoved?.();
  }
}
