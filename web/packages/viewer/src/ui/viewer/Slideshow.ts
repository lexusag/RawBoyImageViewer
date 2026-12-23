import type { SettingsStore } from '../../host/index.ts';
import { SlideshowOrder } from '../../kit/index.ts';
import { Keys } from '../settings.ts';

/** The photos a slideshow runs through: the viewer's. */
export interface SlideshowPhotos {
  count(): number;
  index(): number;
  /** The photo at [index] is still on its way to the screen. */
  isLoading(): boolean;
  show(index: number): void;
  /** It came to its last photo. */
  ended(): void;
  changed(): void;
}

/** One photo after another, in order or random, until the last; keeps the display awake meanwhile. */
export class Slideshow {
  isRunning = false;
  private order: number[] = [];
  private position = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private awake: Promise<WakeLockSentinel | null> | null = null;

  constructor(private readonly settings: SettingsStore, private readonly photos: SlideshowPhotos) {}

  /** Seconds each photo shows. */
  get seconds(): number {
    return SlideshowOrder.clampedSeconds(this.settings.number(Keys.slideshowSeconds));
  }

  set seconds(seconds: number) {
    this.settings.set(Keys.slideshowSeconds, SlideshowOrder.clampedSeconds(seconds));
    if (this.isRunning) this.wait();
    this.photos.changed();
  }

  get random(): boolean {
    return this.settings.bool(Keys.slideshowRandom);
  }

  /** Starts anew from the photo on screen. */
  set random(random: boolean) {
    this.settings.set(Keys.slideshowRandom, random);
    this.restart();
    this.photos.changed();
  }

  /** Counted from 1. */
  get step(): number {
    return this.isRunning ? this.position + 1 : 0;
  }

  get total(): number {
    return this.order.length;
  }

  /** The photo after this one, to load ahead. */
  get next(): number | undefined {
    return this.order[this.position + 1];
  }

  start(): void {
    this.isRunning = true;
    this.restart();
    // Without it the display goes dark on time.
    this.awake ??= navigator.wakeLock?.request('screen').catch(() => null) ?? null;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.isRunning = false;
    this.order = [];
    void this.awake?.then((lock) => lock?.release());
    this.awake = null;
  }

  /** There are other photos now: goes on from the one on screen, or stops when that is the only one. */
  restart(): void {
    if (!this.isRunning) return;
    const [count, index] = [this.photos.count(), this.photos.index()];
    if (count < 2) return this.stop();
    this.order = SlideshowOrder.sequence({ count, start: index, random: this.random });
    this.position = 0;
    this.wait();
  }

  /** One forwards or back by hand; the wait starts again. */
  move(by: 1 | -1): void {
    const to = this.order[this.position + by];
    if (to === undefined) return;
    this.position += by;
    this.wait();
    this.photos.show(to);
  }

  /** Another way led to the photo at [index]. */
  jumped(index: number): void {
    if (!this.isRunning) return;
    const at = this.order.indexOf(index);
    if (at < 0) return this.restart();
    this.position = at;
    this.wait();
  }

  /** The photo is on screen: from now on its time counts. */
  arrived(): void {
    if (this.isRunning) this.wait();
  }

  private wait(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Slower than the slides: [arrived] starts its time.
      if (this.photos.isLoading()) this.wait();
      else if (this.next !== undefined) this.move(1);
      else this.photos.ended();
    }, this.seconds * 1000);
  }
}
