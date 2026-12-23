import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ViewerCommand } from '../../src/kit/index.ts';
import { PhotoZoom } from '../../src/ui/viewer/PhotoZoom.ts';
import { PointerInput, type WheelInput } from '../../src/ui/viewer/PointerInput.ts';

const MIDDLE = { x: 500, y: 300 };
let zoom: PhotoZoom;
let sent: string[];
let input: PointerInput;
let taps: number;
let wheelZooms: boolean;
let navigates: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  [sent, taps, wheelZooms, navigates] = [[], 0, false, true];
  zoom = new PhotoZoom();
  zoom.setArea({ x: 0, y: 0, width: 1000, height: 600 }, 2);
  zoom.setPhoto({ width: 6000, height: 4000 });
  input = new PointerInput({
    zoom, hasPhoto: true, size: { width: 1000, height: 600 },
    get navigates() {
      return navigates;
    },
    get wheelZooms() {
      return wheelZooms;
    },
    send: (command: ViewerCommand) => sent.push('edge' in command ? `${command.kind} ${command.edge}` : command.kind),
    tapped: () => taps++,
  });
});
afterEach(() => {
  input.dispose();
  vi.useRealTimers();
});

const wheel = (now: number, init: Partial<WheelInput>, at = MIDDLE) => input.wheel({ deltaX: 0, deltaY: 0, notches: 0, ctrl: false, ...init }, at, now);
const notch = (now: number, down = true) => wheel(now, down ? { deltaY: 100, notches: -120 } : { deltaY: -100, notches: 120 });
const drag = (id: number, isTouch: boolean, ...points: { x: number; y: number }[]) => {
  input.down(id, points[0], isTouch);
  for (const point of points.slice(1)) input.move(id, point);
  input.up(id);
};

test('the bottom band steps once per click, and repeats while held', () => {
  input.down(1, { x: 700, y: 580 }, false);
  expect(sent).toEqual(['next']);
  vi.advanceTimersByTime(399);
  expect(sent).toHaveLength(1);
  vi.advanceTimersByTime(1 + 2 * 120);
  expect(sent).toHaveLength(4);
  input.up(1);
  vi.advanceTimersByTime(1000);
  expect(sent).toHaveLength(4);
  drag(1, false, { x: 100, y: 580 });
  expect(sent.at(-1)).toBe('previous');
  input.doubleClick({ x: 100, y: 580 });
  expect(sent).toHaveLength(5);
  input.doubleClick(MIDDLE);
  expect(sent.at(-1)).toBe('close');
});

test('holding looks at 1:1 where the pointer is, dragging looks around, and letting go fits again', () => {
  const at = { x: 200, y: 200 };
  input.down(1, at, false);
  vi.advanceTimersByTime(140);
  expect(zoom.isFit).toBe(true);
  vi.advanceTimersByTime(10);
  expect(zoom.devicePixels).toBe(1);
  const before = zoom.frame!;
  input.move(1, { x: 230, y: 190 });
  expect(zoom.frame).toMatchObject({ x: before.x + 60, y: before.y - 20 });
  input.up(1);
  expect(zoom.isFit).toBe(true);
  // A quick click does nothing.
  drag(1, false, at);
  vi.advanceTimersByTime(1000);
  expect([zoom.isFit, sent]).toEqual([true, []]);
});

test('the wheel changes photos at fit, zooms once zoomed in, and rests before it changes photos again', () => {
  notch(0);
  notch(0.1, false);
  expect(sent).toEqual(['next', 'previous']);
  zoom.by(1.25);
  notch(1);
  expect(zoom.isFit).toBe(true);
  notch(1.1);
  notch(1.4);
  expect(sent).toHaveLength(2);
  notch(1.9);
  expect(sent).toHaveLength(3);
});

test('set to zoom, the wheel never changes photos', () => {
  wheelZooms = true;
  notch(0, false);
  expect(zoom.isFit).toBe(false);
  notch(1);
  notch(2);
  expect([zoom.isFit, sent]).toEqual([true, []]);
});

test('one swipe over the touchpad is one photo, however long it glides', () => {
  let now = 0;
  const glide = (deltas: number[]) => deltas.forEach((deltaX) => wheel((now += 0.016), { deltaX, notches: -deltaX * 1.2 }));
  glide([5, 20, 40, 40, 30, 20, 10, 5, 3, 2]);
  expect(sent).toEqual(['next']);
  // Pushed again before the glide ended.
  glide([12, 30, 40, 30, 10, 4]);
  expect(sent).toEqual(['next', 'next']);
  glide([-20, -40, -30]);
  expect(sent).toEqual(['next', 'next', 'previous']);
});

test('over the touchpad, a pinch zooms and two fingers move the zoomed photo', () => {
  wheel(0, { deltaY: -20, notches: 24, ctrl: true });
  expect(zoom.isFit).toBe(false);
  zoom.toOneToOne(MIDDLE);
  const before = zoom.frame!;
  wheel(0.1, { deltaX: 10, deltaY: -5, notches: 6 });
  expect(zoom.frame).toMatchObject({ x: before.x - 20, y: before.y + 10 });
  expect(sent).toEqual([]);
});

test('fingers swipe between photos, and pull panels in from the edges', () => {
  drag(1, true, { x: 700, y: 300 }, { x: 620, y: 310 }, { x: 400, y: 310 });
  drag(1, true, { x: 200, y: 300 }, { x: 290, y: 310 });
  drag(1, true, { x: 5, y: 300 }, { x: 80, y: 310 });
  drag(1, true, { x: 995, y: 300 }, { x: 900, y: 310 });
  drag(1, true, { x: 500, y: 3 }, { x: 500, y: 90 });
  drag(1, true, { x: 500, y: 300 }, { x: 500, y: 400 });
  vi.advanceTimersByTime(1000);
  expect([sent, taps]).toEqual([['next', 'previous', 'togglePanel left', 'togglePanel right', 'togglePanel top'], 0]);
});

test('a tap waits for a second one, which zooms', () => {
  drag(1, true, MIDDLE);
  expect(taps).toBe(0);
  vi.advanceTimersByTime(300);
  expect(taps).toBe(1);
  drag(1, true, MIDDLE);
  drag(1, true, MIDDLE);
  vi.advanceTimersByTime(1000);
  expect([taps, zoom.devicePixels]).toEqual([1, 1]);
  drag(1, true, { x: 900, y: 580 });
  expect(sent).toEqual([]); // zoomed in, there is no band
});

test('two fingers zoom about the point between them, and the last one left does nothing', () => {
  input.down(1, { x: 400, y: 300 }, true);
  input.down(2, { x: 600, y: 300 }, true);
  const before = zoom.devicePixels;
  input.move(2, { x: 800, y: 300 });
  expect(zoom.devicePixels).toBeCloseTo(before * 2);
  input.up(2);
  const after = zoom.frame;
  input.move(1, { x: 200, y: 300 });
  expect(zoom.frame).toEqual(after);
  input.up(1);
  vi.advanceTimersByTime(1000);
  expect([sent, taps]).toEqual([[], 0]);
});

test('in Compare nothing changes the photo: the wheel and a double click zoom, and only a click is a click', () => {
  navigates = false;
  notch(0, false);
  expect(zoom.isFit).toBe(false);
  notch(1);
  input.doubleClick(MIDDLE);
  expect(zoom.devicePixels).toBe(1);
  input.doubleClick(MIDDLE);
  const bottom = { x: 900, y: 590 };
  expect(input.band(bottom)).toBeNull();
  drag(1, true, { x: 700, y: 300 }, { x: 600, y: 300 }, { x: 400, y: 300 });
  drag(1, true, { x: 2, y: 300 }, { x: 60, y: 300 }, { x: 160, y: 300 });
  expect(sent).toEqual([]);

  const click = (to = MIDDLE) => {
    input.down(1, MIDDLE, false);
    if (to !== MIDDLE) input.move(1, to);
    return input.up(1);
  };
  expect(click()).toBe(true);
  input.doubleClick(MIDDLE);
  expect([click(), click({ x: 560, y: 300 })]).toEqual([true, false]);
  zoom.toFit();
  input.down(1, MIDDLE, false);
  vi.advanceTimersByTime(1000);
  expect(input.up(1)).toBe(false); // it peeked
});
