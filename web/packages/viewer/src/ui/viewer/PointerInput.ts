import { BottomBand, type PanelEdge, type Point2D, type Size2D, type ViewerCommand } from '../../kit/index.ts';
import { ZOOM_STEP, type PhotoZoom } from './PhotoZoom.ts';

/** Seconds the button must stay down before a click becomes a look at 1:1. */
const PEEK_DELAY = 0.15;
/** Seconds the wheel must rest after zooming or panning before it changes photos: zooming out must not run on into them. */
const NAVIGATION_PAUSE = 0.4;
/** A wheel's notch in `wheelDelta`; touchpads and finely scrolling mice send less at a time. */
const NOTCH = 120;
/** Seconds without events that end a swipe over the touchpad. */
const SWIPE_PAUSE = 0.15;
/** CSS pixels that make a swipe, with fingers or over the touchpad. */
const SWIPE = 60;
/** A mouse that moved less than this didn't drag, and a finger less than that didn't move. */
const SLOP = { mouse: 3, touch: 10 };
/** How near the edge a finger has to start to pull that edge's panel in. */
const EDGE_START = 32;
/** Seconds a tap waits for a second one. */
const DOUBLE_TAP = 0.3;

export interface WheelInput {
  deltaX: number;
  deltaY: number;
  /** `wheelDeltaX || wheelDeltaY`: tells notches from the rest. */
  notches: number;
  /** Ctrl, which is also how a pinch over the touchpad arrives. */
  ctrl: boolean;
}

/** What the viewer does with what [PointerInput] makes of the mouse, the touchpad and fingers. */
export interface InputTarget {
  zoom: PhotoZoom;
  /** A photo is on screen. */
  readonly hasPhoto: boolean;
  /** The bottom band, swipes and the wheel change photos. Without it (Compare) the wheel zooms, and so does a double click. */
  readonly navigates: boolean;
  /** Setting: the wheel zooms, always. */
  readonly wheelZooms: boolean;
  readonly size: Size2D;
  send(command: ViewerCommand): void;
  /** A finger's tap on the photo. */
  tapped(): void;
}

type Gesture =
  /** Pressed on a fitted photo; becomes a peek. */
  | { kind: 'press' }
  | { kind: 'peek' }
  | { kind: 'pan'; moved: boolean }
  /** Holding the bottom band. */
  | { kind: 'repeat' }
  | { kind: 'touch'; moved: boolean; edge: PanelEdge | null }
  | { kind: 'pinch' }
  /** Nothing more until every finger or button is up. */
  | { kind: 'done' };

/**
 * Makes commands and zooming out of the pointers and the wheel, by PLAN.md §2: the bottom band, the peek at 1:1, panning,
 * swipes and pinches. Knows nothing of the DOM: positions are CSS pixels in the canvas, times seconds.
 */
export class PointerInput {
  /** Whether the pointer shows a hand that holds the photo. */
  onGrab?: (isHolding: boolean) => void;
  private gesture: Gesture | null = null;
  private start: Point2D = { x: 0, y: 0 };
  private readonly pointers = new Map<number, Point2D>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tap: { at: Point2D; timer: ReturnType<typeof setTimeout> } | null = null;
  private lastZoom = -Infinity;
  private swipe = { at: -Infinity, distance: 0, speed: 0, fired: false };

  constructor(private readonly target: InputTarget) {}

  dispose(): void {
    clearTimeout(this.timer);
    clearTimeout(this.tap?.timer);
  }

  /** `previous` or `next` for a point in the bottom band, while the photo fits. */
  band(at: Point2D): ViewerCommand | null {
    const { zoom, hasPhoto, navigates } = this.target;
    return navigates && hasPhoto && zoom.isFit ? BottomBand.command(at, zoom.area) : null;
  }

  // Mouse, pen and fingers

  down(id: number, at: Point2D, isTouch: boolean): void {
    this.pointers.set(id, at);
    if (this.pointers.size === 2) {
      clearTimeout(this.timer);
      this.gesture = { kind: 'pinch' };
      return;
    }
    if (this.pointers.size > 2 || !this.target.hasPhoto) return;
    this.start = at;
    const command = this.band(at);
    if (isTouch) {
      this.gesture = { kind: 'touch', moved: false, edge: this.edge(at) };
    } else if (command) {
      this.target.send(command);
      this.gesture = { kind: 'repeat' };
      this.repeat(command, BottomBand.repeatDelay);
    } else if (this.target.zoom.isFit) {
      this.gesture = { kind: 'press' };
      this.timer = setTimeout(() => this.peek(), PEEK_DELAY * 1000);
    } else {
      this.gesture = { kind: 'pan', moved: false };
      this.onGrab?.(true);
    }
  }

  move(id: number, at: Point2D): void {
    const before = this.pointers.get(id);
    if (!before || !this.gesture) return;
    const others = [...this.pointers].filter(([other]) => other !== id).map(([, point]) => point);
    this.pointers.set(id, at);
    const { zoom } = this.target;
    const by = { x: at.x - before.x, y: at.y - before.y };
    switch (this.gesture.kind) {
      case 'press':
        if (distance(at, this.start) < SLOP.mouse) return;
        this.peek();
        zoom.pan({ x: at.x - this.start.x, y: at.y - this.start.y });
        break;
      case 'pan':
        this.gesture.moved ||= distance(at, this.start) >= SLOP.mouse;
        zoom.pan(by);
        break;
      case 'peek':
        zoom.pan(by);
        break;
      case 'pinch': {
        const other = others[0];
        const apart = distance(before, other);
        if (apart > 0) zoom.by(distance(at, other) / apart, middle(before, other));
        zoom.pan({ x: by.x / 2, y: by.y / 2 });
        break;
      }
      case 'touch':
        this.touchMoved(this.gesture, at, by);
    }
  }

  /** True when it ended a mouse's click: no peek, no drag. */
  up(id: number, isCancelled = false): boolean {
    const at = this.pointers.get(id);
    if (!at) return false;
    this.pointers.delete(id);
    clearTimeout(this.timer);
    const { gesture } = this;
    if (this.pointers.size > 0) {
      // The finger that is left doesn't pull the photo along.
      this.gesture = { kind: 'done' };
      return false;
    }
    this.gesture = null;
    if (gesture?.kind === 'peek') this.target.zoom.toFit();
    if (gesture?.kind === 'peek' || gesture?.kind === 'pan') this.onGrab?.(false);
    if (gesture?.kind === 'touch' && !gesture.moved && !isCancelled) this.tapped(at);
    return !isCancelled && (gesture?.kind === 'press' || (gesture?.kind === 'pan' && !gesture.moved));
  }

  /** A mouse's double click: back to the browser, or 1:1 in Compare. The bottom band counts its clicks one by one. */
  doubleClick(at: Point2D): void {
    if (!this.target.navigates) this.target.zoom.toggle(at);
    else if (!this.band(at)) this.target.send({ kind: 'close' });
  }

  /** The menu opened: whatever was going on is over. */
  cancel(): void {
    for (const id of [...this.pointers.keys()]) this.up(id, true);
  }

  // The wheel and the touchpad

  wheel({ deltaX, deltaY, notches, ctrl }: WheelInput, at: Point2D, now: number): void {
    const { zoom, wheelZooms, hasPhoto, navigates } = this.target;
    if (!hasPhoto || (deltaX === 0 && deltaY === 0)) return;
    const isNotched = notches !== 0 && notches % NOTCH === 0;
    if (ctrl || (wheelZooms && deltaY !== 0) || (isNotched && !(navigates && zoom.isFit))) {
      this.lastZoom = now;
      const steps = isNotched ? notches / NOTCH : ctrl ? 0 : -deltaY / 100;
      zoom.by(steps === 0 ? Math.exp(-deltaY / 100) : ZOOM_STEP ** steps, at);
    } else if (!zoom.isFit) {
      this.lastZoom = now;
      zoom.pan({ x: -deltaX, y: -deltaY });
    } else if (!navigates) {
      return;
    } else if (now - this.lastZoom < NAVIGATION_PAUSE) {
      // Still the wheel that zoomed out to fit.
      this.lastZoom = now;
    } else if (isNotched) {
      this.target.send({ kind: notches < 0 ? 'next' : 'previous' });
    } else {
      this.swiped(Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY, now);
    }
  }

  /** One photo per swipe over the touchpad, however long it runs on; a new push within that is a new swipe. */
  private swiped(delta: number, now: number): void {
    const speed = Math.abs(delta);
    const { at, distance: before, speed: last, fired } = this.swipe;
    const isNew = now - at > SWIPE_PAUSE || Math.sign(delta) === -Math.sign(before) || (fired && speed > 10 && speed > 2 * last);
    const total = (isNew ? 0 : before) + delta;
    this.swipe = { at: now, distance: total, speed, fired: !isNew && fired };
    if (this.swipe.fired || Math.abs(total) < SWIPE) return;
    this.swipe.fired = true;
    this.target.send({ kind: total > 0 ? 'next' : 'previous' });
  }

  private repeat(command: ViewerCommand, delay: number): void {
    this.timer = setTimeout(() => {
      this.target.send(command);
      this.repeat(command, BottomBand.repeatInterval);
    }, delay * 1000);
  }

  private peek(): void {
    clearTimeout(this.timer);
    this.gesture = { kind: 'peek' };
    this.target.zoom.toOneToOne(this.start);
    this.onGrab?.(true);
  }

  private touchMoved(gesture: Gesture & { kind: 'touch' }, at: Point2D, by: Point2D): void {
    const { zoom } = this.target;
    const [dx, dy] = [at.x - this.start.x, at.y - this.start.y];
    if (!gesture.moved && Math.hypot(dx, dy) < SLOP.touch) return;
    gesture.moved = true;
    const { edge } = gesture;
    if (edge && this.target.navigates) {
      const inward = { left: dx, right: -dx, top: dy }[edge];
      if (inward < SWIPE) return;
      this.gesture = { kind: 'done' };
      this.target.send({ kind: 'togglePanel', edge });
    } else if (!zoom.isFit) {
      zoom.pan(by);
    } else if (this.target.navigates && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)) {
      this.gesture = { kind: 'done' };
      this.target.send({ kind: dx < 0 ? 'next' : 'previous' });
    }
  }

  private tapped(at: Point2D): void {
    const { tap } = this;
    clearTimeout(tap?.timer);
    this.tap = null;
    const command = this.band(at);
    if (command) this.target.send(command);
    else if (tap && distance(tap.at, at) < SWIPE) this.target.zoom.toggle(at);
    else {
      const timer = setTimeout(() => {
        this.tap = null;
        this.target.tapped();
      }, DOUBLE_TAP * 1000);
      this.tap = { at, timer };
    }
  }

  private edge({ x, y }: Point2D): PanelEdge | null {
    if (y < EDGE_START) return 'top';
    if (x < EDGE_START) return 'left';
    return x > this.target.size.width - EDGE_START ? 'right' : null;
  }
}

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point2D, b: Point2D) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
