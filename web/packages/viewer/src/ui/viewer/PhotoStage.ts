import type { Point2D } from '../../kit/index.ts';
import { Keys } from '../settings.ts';
import type { AppModel } from '../AppModel.ts';
import { insets } from './EdgePanels.ts';
import { PhotoPainter } from './PhotoPainter.ts';
import { PointerInput } from './PointerInput.ts';
import type { ViewerSession } from './ViewerSession.ts';

/** The photo's canvas: keeps it as sharp as the display, draws what the session shows, and hands its events to `PointerInput`. */
export class PhotoStage {
  /** The mouse is over the bottom band, or left it. */
  onBand?: (isOver: boolean) => void;
  private painter: PhotoPainter | null = null;
  private readonly session: ViewerSession;
  private readonly input: PointerInput;
  private readonly events = new AbortController();
  private readonly resizes: ResizeObserver;
  private readonly stopHearing: (() => void)[];
  private frame = 0;
  private onZoomChange: (() => void) | undefined;

  /** [scale] is the interface size, which the panels have and the photo hasn't. */
  constructor(private readonly canvas: HTMLCanvasElement, app: AppModel, private readonly scale: number) {
    const session = (this.session = app.viewer);
    const { settings } = app.hosts;
    this.input = new PointerInput({
      zoom: session.zoom,
      send: (command) => session.handle(command),
      tapped: () => {
        if (!session.panels.close()) session.panels.toggleChrome();
      },
      get hasPhoto() {
        return session.shown !== null;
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
    this.stopHearing = [session.subscribe(sync), session.panels.subscribe(() => this.layOut())];
    const before = session.zoom.onChange;
    this.onZoomChange = before;
    session.zoom.onChange = () => {
      before?.();
      this.canvas.toggleAttribute('data-zoomed', !session.zoom.isFit);
      this.redraw();
    };
    sync();
  }

  dispose(): void {
    this.session.zoom.onChange = this.onZoomChange;
    this.stopHearing.forEach((stop) => stop());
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
      this.session.say('The graphics card can’t show photos here');
    }
  }

  /** The session shows something else. */
  private sync(): void {
    const { painter, session: { shown, full } } = this;
    painter?.setPreview(shown?.preview ?? null);
    painter?.setFull(full);
    this.redraw();
  }

  private layOut(): void {
    const { canvas, scale, session: { zoom, panels } } = this;
    const { width, height } = canvas.getBoundingClientRect();
    if (width === 0) return;
    const { left, right, top } = insets(panels.reserved);
    const [x, y] = [left * scale, top * scale];
    // What the display really draws per CSS pixel, which differs from `devicePixelRatio` by a rounding.
    zoom.setArea({ x, y, width: Math.max(width - x - right * scale, 1), height: Math.max(height - y, 1) }, canvas.width / width);
  }

  private redraw(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // What the session freed since is not in the painter either: both changed in one go.
      if (this.painter?.uploadMore()) this.redraw();
      this.draw();
    });
  }

  private draw(): void {
    const { zoom, showClipping } = this.session;
    this.painter?.draw(zoom.frame, zoom.crop, zoom.isFit, showClipping);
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
    on('pointerup', (e) => input.up(e.pointerId));
    on('pointercancel', (e) => input.up(e.pointerId, true));
    on('pointerleave', () => showBand(null));
    let lastPointer = '';
    on('click', (e) => (lastPointer = (e as PointerEvent).pointerType));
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
