import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalStorageSettings } from '../../src/host/index.ts';
import { Slideshow } from '../../src/ui/viewer/Slideshow.ts';

let photos: { count: number; index: number; loading: boolean; ended: number };
let shown: number[];
let show: Slideshow;
let settings: LocalStorageSettings;

beforeEach(() => {
  vi.useFakeTimers();
  const stored = new Map<string, string>();
  settings = new LocalStorageSettings('', {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  photos = { count: 5, index: 1, loading: false, ended: 0 };
  shown = [];
  show = new Slideshow(settings, {
    count: () => photos.count, index: () => photos.index, isLoading: () => photos.loading, changed: () => {},
    show: (index) => shown.push((photos.index = index)),
    ended: () => {
      photos.ended++;
      show.stop();
    },
  });
});
afterEach(() => {
  show.stop();
  vi.useRealTimers();
});

test('from the photo on screen to the last one, four seconds each', () => {
  show.start();
  expect([show.seconds, show.step, show.total, show.next]).toEqual([4, 1, 4, 2]);
  vi.advanceTimersByTime(3999);
  expect(shown).toEqual([]);
  vi.advanceTimersByTime(8001);
  expect([shown, show.step]).toEqual([[2, 3, 4], 4]);
  vi.advanceTimersByTime(60_000);
  expect([photos.ended, show.isRunning]).toEqual([1, false]);
});

test('the interval is remembered and held between 1 and 30 seconds', () => {
  show.start();
  show.seconds = 99;
  expect([show.seconds, settings.number('viewer.slideshowSeconds')]).toEqual([30, 30]);
  show.seconds = 2;
  vi.advanceTimersByTime(2000);
  expect(shown).toEqual([2]);
});

test('random order shows every photo once, the one on screen first', () => {
  show.random = true;
  show.start();
  expect([show.step, show.total]).toEqual([1, 5]);
  vi.advanceTimersByTime(4000 * 4);
  expect([...shown].sort()).toEqual([0, 2, 3, 4]);
  show.move(-1);
  expect(shown.at(-1)).toBe(shown[2]);
});

test('moving by hand starts the wait again, and a slow photo gets its time once it is there', () => {
  show.start();
  vi.advanceTimersByTime(3000);
  show.move(1);
  vi.advanceTimersByTime(3000);
  expect(shown).toEqual([2]);
  photos.loading = true;
  vi.advanceTimersByTime(30_000);
  expect(shown).toEqual([2]);
  photos.loading = false;
  show.arrived();
  vi.advanceTimersByTime(3999);
  expect(shown).toEqual([2]);
  vi.advanceTimersByTime(1);
  expect(shown).toEqual([2, 3]);
  photos.index = 0;
  show.jumped(0); // before where it began
  expect([show.step, show.total]).toEqual([1, 5]);
});

test('with one photo left it stops', () => {
  show.start();
  photos.count = 1;
  show.restart();
  expect(show.isRunning).toBe(false);
});
