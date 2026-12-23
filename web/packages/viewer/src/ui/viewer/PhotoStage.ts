import type { SettingsStore, Unsubscribe } from '../../host/index.ts';
import type { LoadedImage } from '../../imaging/index.ts';
import type { Point2D, ViewerCommand } from '../../kit/index.ts';
import { Keys } from '../settings.ts';
import { PhotoPainter } from './PhotoPainter.ts';
import type { PhotoZoom } from './PhotoZoom.ts';
import { PointerInput } from './PointerInput.ts';

/** A slideshow's crossfade. */
const FADE_MS = 600;

/** A photo on screen and what the pointer does to it: the viewer, or one of Compare's panes. */
export interface StageTarget {
  readonly zoom: PhotoZoom;
  /** The photo at about the display's size, until the next one is there. */
  readonly preview: LoadedImage | null;
  readonly full: LoadedImage | null;
  readonly showClipping: boolean;
  /** The next photo comes in over the last. */
  readonly fades: boolean;
  /** What the photo leaves free, in the interface's pixels. */
  readonly margins: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
  /** See `InputTarget.navigates`. */
  readonly navigates: boolean;
  /** Hears of anything above. */
  subscribe(listener: () => void): Unsubscribe;
  handle(command: ViewerCommand): void;
  /** A finger's tap. */
  tapped(): void;
  /** A mouse's click that was neither a peek nor a drag. */
  clicked?(): void;
  say(text: string): void;
}

/** The photo's canvas: keeps it as sharp as the display, draws what the target shows, and hands its events to `PointerInput`. */
export class PhotoStage {
  /** The mouse is over the bottom band, or left it. */
  onBand?: (isOver: boolean) => void;
  private painter: PhotoPainter | null = null;
  private drawn: Parameters<PhotoPainter['draw']> | null = null;
  private fade: HTMLCanvasElement | null = null;
  private readonly input: PointerInput;
  private readonly events = new AbortController();
  private readonly resizes: ResizeObserver;
  private readonly stopHearing: Unsubscribe;
  private frame = 0;
  private onZoomChange: (() => void) | undefined;

  /** [scale] is the interface size, which the panels have and the photo hasn't. */
  constructor(private readonly canvas: HTMLCanvasElement, private readonly target: StageTarget, settings: SettingsStore, private readonly scale: number) {
    this.input = new PointerInput({
      zoom: target.zoom,
      navigates: target.navigates,
      send: (command) => target.handle(command),
      tapped: () => target.tapped(),
      get hasPhoto() {
        return target.preview !== null;
      },
      get wheelZooms() {
        return settings.get(Keys.wheel) === 'zoom';
      },
      get size() {
        const { width, height } = canvas.getBoundingClientRect();
        return { width, height };
      },
    });
    this.input.onGrab = (isHolding) => canvas.toggleAttribute('data-holding', isHolding);
    this.start();
    this.listen();
    this.resizes = new ResizeObserver(([entry]) => {
      const [box] = entry.devicePixelContentBoxSize;
      canvas.width = box.inlineSize;
      canvas.height = box.blockSize;
      this.layOut();
      // Now, not in the next frame: a resized canvas is empty.
      this.draw();
    });
    this.resizes.observe(canvas, { box: 'device-pixel-content-box' });
    const sync = () => this.sync();
    this.stopHearing = target.subscribe(sync);
    const before = target.zoom.onChange;
    this.onZoomChange = before;
    target.zoom.onChange = () => {
      before?.();
      this.canvas.toggleAttribute('data-zoomed', !target.zoom.isFit);
      this.redraw();
    };
    sync();
  }

  dispose(): void {
    this.target.zoom.onChange = this.onZoomChange;
    this.stopHearing();
    this.fade?.remove();
    this.resizes.disconnect();
    this.events.abort();
    this.input.dispose();
    cancelAnimationFrame(this.frame);
    this.painter?.dispose();
  }

  private start(): void {
    try {
      this.painter = new PhotoPainter(this.canvas);
    } catch (e) {
      console.error(e);
      this.target.say('The graphics card can’t show photos here');
    }
  }

  /** The target shows something else, or beside something else. */
  private sync(): void {
    const { painter, target: { preview, full, fades } } = this;
    this.layOut();
    if (fades && preview && painter?.shows(preview) === false) this.fadeOut();
    painter?.setPreview(preview);
    painter?.setFull(full);
    this.redraw();
  }

  /** Lays the photo on screen over the next one, and lets it go slowly. */
  private fadeOut(): void {
    const { canvas, painter, drawn } = this;
    if (!painter || !drawn?.[0] || canvas.width === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.fade?.remove();
    const copy = (this.fade = document.createElement('canvas'));
    [copy.width, copy.height] = [canvas.width, canvas.height];
    // The canvas is empty since its last frame: once more, and copied before this one ends.
    painter.draw(...drawn);
    copy.getContext('2d')!.drawImage(canvas, 0, 0);
    copy.className = 'rbv-fade';
    canvas.after(copy);
    copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-in-out' }).onfinish = () => copy.remove();
  }

  private layOut(): void {
    const { canvas, scale, target: { zoom, margins } } = this;
    const { width, height } = canvas.getBoundingClientRect();
    if (width === 0) return;
    const { left, right, top, bottom } = margins;
    const [x, y] = [left * scale, top * scale];
    // What the display really draws per CSS pixel, which differs from `devicePixelRatio` by a rounding.
    zoom.setArea({ x, y, width: Math.max(width - x - right * scale, 1), height: Math.max(height - y - bottom * scale, 1) }, canvas.width / width);
  }

  private redraw(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // What the target freed since is not in the painter either: both changed in one go.
      if (this.painter?.uploadMore()) this.redraw();
      this.draw();
    });
  }

  private draw(): void {
    const { zoom, showClipping } = this.target;
    this.drawn = [zoom.frame, zoom.crop, zoom.isFit, showClipping];
    this.painter?.draw(...this.drawn);
  }

  private listen(): void {
    const { canvas, input, events: { signal } } = this;
    const at = (e: MouseEvent): Point2D => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const showBand = (band: string | null) => {
      if (band === null) delete canvas.dataset.band;
      else canvas.dataset.band = band;
      this.onBand?.(band !== null);
    };
    const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (e: HTMLElementEventMap[K]) => void, passive = true) =>
      canvas.addEventListener(type, listener, { signal, passive });
    on('pointerdown', (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      input.down(e.pointerId, at(e), e.pointerType === 'touch');
    });
    on('pointermove', (e) => {
      input.move(e.pointerId, at(e));
      if (e.pointerType !== 'touch') showBand(input.band(at(e))?.kind ?? null);
    });
    let isClick = false;
    on('pointerup', (e) => (isClick = input.up(e.pointerId)));
    on('pointercancel', (e) => input.up(e.pointerId, true));
    on('pointerleave', () => showBand(null));
    let lastPointer = '';
    on('click', (e) => {
      lastPointer = (e as PointerEvent).pointerType;
      // The second click of a double one is only that.
      if (isClick && e.detail < 2) this.target.clicked?.();
      isClick = false;
    });
    // A finger's double tap zooms.
    on('dblclick', (e) => lastPointer !== 'touch' && input.doubleClick(at(e)));
    on('contextmenu', () => input.cancel());
    on('wheel', (e) => {
      e.preventDefault();
      const { wheelDeltaX = 0, wheelDeltaY = 0 } = e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
      input.wheel({ deltaX: e.deltaX, deltaY: e.deltaY, notches: wheelDeltaY || wheelDeltaX, ctrl: e.ctrlKey }, at(e), e.timeStamp / 1000);
    }, false);
    canvas.addEventListener('webglcontextlost', (e) => {
      // Says that it may come back: after a driver update, or when the graphics card hung.
      e.preventDefault();
      this.painter = null;
    }, { signal });
    canvas.addEventListener('webglcontextrestored', () => {
      this.start();
      this.sync();
    }, { signal });
  }
}
