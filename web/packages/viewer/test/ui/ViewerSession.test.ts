import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryFileHost, type SettingsStore, type ShellHost } from '../../src/host/index.ts';
import { XmpSidecar } from '../../src/kit/index.ts';
import { AppModel } from '../../src/ui/index.ts';
import { FakePictures } from '../imaging/fakes.ts';

const FOLDER = 'C:\\Photos';
const path = (name: string) => `${FOLDER}\\${name}`;
let host: MemoryFileHost;
let pictures: FakePictures;
let app: AppModel;
let screen: string[];

const settings = () => {
  const values = new Map<string, unknown>();
  const get = (key: string) => values.get(key);
  return {
    get, set: (key: string, value: unknown) => values.set(key, value), onChange: () => () => {},
    number: (key: string) => Number(get(key) ?? 0), string: get, bool: (key: string) => get(key) === true, strings: (key: string) => get(key) ?? [],
  } as unknown as SettingsStore;
};

beforeEach(async () => {
  host = new MemoryFileHost({ windows: true });
  await host.mkdir(FOLDER);
  for (const name of ['a.jpg', 'b.jpg', 'c.mp4', 'd.jpg', 'e.jpg', 'f.jpg', 'g.jpg']) await host.writeFileAtomic(path(name), new Uint8Array(1));
  pictures = new FakePictures();
  pictures.size = { width: 6000, height: 3000 };
  screen = [];
  const windows = {
    onDisplaysChanged: () => () => {}, enterFullScreen: async () => void screen.push('fill'), leaveFullScreen: async () => void screen.push('leave'),
  };
  app = new AppModel({ files: host, pictures, settings: settings(), shell: { can: {}, windows, confirmQuit: () => () => {}, onLowMemory: () => () => {} } as unknown as ShellHost });
  app.browser.sort = 'name';
  await app.browse(FOLDER);
});
afterEach(() => {
  app.dispose();
  expect(pictures.alive).toBe(0);
});

const shows = async (name: string) => {
  await vi.waitFor(() => expect(app.viewer.shown?.photo.id).toBe(name));
  expect(app.viewer.current?.id).toBe(name);
};
const photosAsked = () => pictures.asked.map((a) => host.paths.name(a.path));

test('it steps through the pictures in the browser’s order, and the browser ends where it did', async () => {
  app.openPhoto('b.jpg');
  await shows('b.jpg');
  expect(screen).toEqual(['fill']);
  app.viewer.handle({ kind: 'next' });
  await shows('d.jpg'); // past the video
  app.viewer.handle({ kind: 'last' });
  app.viewer.handle({ kind: 'next' });
  await shows('g.jpg');
  app.viewer.handle({ kind: 'dismiss' });
  expect([app.viewer.isOpen, app.browser.anchor, screen]).toEqual([false, 'g.jpg', ['fill', 'leave']]);
  app.openPhoto('c.mp4');
  expect(app.viewer.isOpen).toBe(false);
});

test('the next three photos and the last one are loaded ahead, but not those keys fly past', async () => {
  app.openPhoto('a.jpg');
  await vi.waitFor(() => expect(photosAsked()).toEqual(['a.jpg', 'b.jpg', 'd.jpg', 'e.jpg']));
  app.viewer.handle({ kind: 'last' });
  app.viewer.handle({ kind: 'previous' });
  await shows('f.jpg');
  expect(photosAsked().slice(4, 5)).toEqual(['f.jpg']);
});

test('photos in the cloud are only loaded ahead when they are next', async () => {
  for (const name of ['b.jpg', 'd.jpg']) host.setOnlineOnly(path(name));
  await app.browser.reload();
  app.openPhoto('a.jpg');
  await vi.waitFor(() => expect(photosAsked()).toEqual(['a.jpg', 'b.jpg', 'e.jpg']));
});

test('Esc closes a panel first, then the viewer', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  app.viewer.handle({ kind: 'togglePanel', edge: 'right' });
  app.viewer.handle({ kind: 'dismiss' });
  expect([app.viewer.isOpen, app.viewer.panels.visible.size]).toEqual([true, 0]);
  app.viewer.handle({ kind: 'dismiss' });
  expect(app.viewer.isOpen).toBe(false);
});

test('zooming in asks for every pixel once, and another photo lets go of them', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  const { zoom } = app.viewer;
  zoom.setArea({ x: 0, y: 0, width: 100, height: 100 }, 1);
  await vi.waitFor(() => expect(photosAsked()).toHaveLength(4));
  expect(app.viewer.full).toBeNull();
  app.viewer.handle({ kind: 'toggleZoom' });
  zoom.pan({ x: 5, y: 5 });
  await vi.waitFor(() => expect(app.viewer.full).not.toBeNull());
  expect(pictures.asked.slice(4)).toEqual([{ path: path('a.jpg'), request: { orientation: undefined } }]);
  expect([zoom.isFit, zoom.devicePixels, app.viewer.isLoading]).toEqual([false, 1, false]);
  app.viewer.handle({ kind: 'next' });
  await shows('b.jpg');
  expect([app.viewer.full, zoom.isFit]).toEqual([null, true]);
});

test('raws that were stepped past are not developed any more, and only the next one ahead', async () => {
  const names = ['1.dng', '2.dng', '3.dng', '4.dng', '5.dng'];
  for (const name of names) await host.writeFileAtomic(path(name), new Uint8Array(64));
  let running: { name: string; go: () => void }[] = [];
  app.dispose();
  const raws = {
    develop: (at: string, request: object, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
      const one = { name: host.paths.name(at), go: () => (over(), resolve()) };
      const over = () => (running = running.filter((other) => other !== one));
      running.push(one);
      signal!.addEventListener('abort', () => (over(), reject(new Error('Stopped'))));
    }).then(() => pictures.develop(at, request)),
  };
  app = new AppModel({ files: host, pictures, settings: settings(), raws });
  app.browser.sort = 'name';
  await app.browse(FOLDER);
  const developing = async (...expected: string[]) => {
    await vi.waitFor(() => expect(running.map(({ name }) => name)).toEqual(expected));
  };
  app.openPhoto('1.dng');
  await developing('1.dng');
  app.viewer.handle({ kind: 'next' });
  await developing('2.dng');
  running.at(-1)!.go();
  await shows('2.dng');
  await developing('3.dng');
  // The one loaded ahead goes on when it is the next on screen.
  app.viewer.handle({ kind: 'next' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  await developing('3.dng');
  running.at(-1)!.go();
  await shows('3.dng');
  await developing('4.dng');
  app.viewer.handle({ kind: 'dismiss' });
  await developing();
});

test('R leaves a photo that is no raw as it is, zoom and all, and says why', async () => {
  app.dispose();
  app = new AppModel({ files: host, pictures, settings: settings(), raws: { develop: (at, request) => pictures.develop(at, request) } });
  app.browser.sort = 'name';
  await app.browse(FOLDER);
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  const { viewer } = app;
  viewer.zoom.setArea({ x: 0, y: 0, width: 100, height: 100 }, 1);
  viewer.handle({ kind: 'toggleZoom' });
  await vi.waitFor(() => expect(viewer.full).not.toBeNull());
  viewer.handle({ kind: 'toggleRealPreview' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect([viewer.realPreview, viewer.zoom.isFit, viewer.full !== null, viewer.flash.text]).toEqual([false, false, true, 'Not a raw: nothing to develop']);
});

test('a photo that can’t be shown says so, and the next one is there', async () => {
  pictures.fails = (at) => at === path('b.jpg');
  app.openPhoto('b.jpg');
  await vi.waitFor(() => expect(app.viewer.error).toContain('b.jpg'));
  expect(app.viewer.shown).toBeNull();
  app.viewer.handle({ kind: 'next' });
  await shows('d.jpg');
  expect(app.viewer.error).toBeNull();
});

test('goes on with the photo when others come and go, and with the next one when it went', async () => {
  app.openPhoto('d.jpg');
  await shows('d.jpg');
  await host.writeFileAtomic(path('aa.jpg'), new Uint8Array(1));
  await app.browser.reload();
  expect([app.viewer.index, app.viewer.current?.id, app.viewer.photos.length]).toEqual([3, 'd.jpg', 7]);
  await host.recycle([path('d.jpg'), path('e.jpg')]);
  await app.browser.reload();
  await shows('f.jpg');
  await host.recycle([path('f.jpg'), path('g.jpg')]);
  await app.browser.reload();
  await shows('b.jpg');
  await host.recycle([path('a.jpg'), path('aa.jpg'), path('b.jpg')]);
  await app.browser.reload();
  expect(app.viewer.isOpen).toBe(false);
});

test('turned or cropped elsewhere, it is shown that way', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  const text = XmpSidecar.write(null, { stars: 3, flag: null }).replace('xmp:Rating', 'xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="6" xmp:Rating');
  await host.writeFileAtomic(path('a.xmp'), new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>);
  await app.browser.reload();
  await vi.waitFor(() => expect(app.viewer.shown?.orientation).toBe(6));
});

test('opening another folder closes it', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  await app.browse('C:\\');
  expect([app.viewer.isOpen, app.browser.folder]).toEqual([false, 'C:\\']);
});

test('inside a host’s window it leaves the display alone', async () => {
  app.options = { ...app.options, viewerInHostWindow: true };
  app.openPhoto('a.jpg');
  app.viewer.handle({ kind: 'toggleFullScreen' });
  await shows('a.jpg');
  expect([screen, app.canFillScreen]).toEqual([[], false]);
});

test('one opening can go the other way than the option says', async () => {
  app.options = { ...app.options, viewerInHostWindow: true };
  app.browser.select('a.jpg');
  app.openTheOtherWay();
  await shows('a.jpg');
  expect([screen.at(-1), app.fillsScreen]).toEqual(['fill', true]);
  app.closeViews();
  expect([app.fillsScreen, app.viewer.isOpen]).toEqual([false, false]);
  app.openPhoto('a.jpg');
  expect([app.fillsScreen, app.canFillScreen]).toEqual([false, false]);
});

test('rating says so and goes on, unless told to stay; undo goes back to the photo', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  app.viewer.handle({ kind: 'setStars', stars: 3 });
  expect(app.viewer.flash.text).toBe('★★★');
  await shows('b.jpg');
  app.hosts.settings.set('culling.autoAdvance', false);
  app.viewer.handle({ kind: 'toggleFlag', flag: 'reject' });
  expect([app.viewer.flash.text, app.viewer.current!.id]).toEqual(['Rejected', 'b.jpg']);
  app.viewer.handle({ kind: 'unflag' });
  expect(app.viewer.flash.text).toBe('Not rated');
  for (let i = 0; i < 3; i++) {
    app.viewer.handle({ kind: 'undo' });
    await vi.waitFor(() => expect(app.viewer.flash.text).toBe('Undone'));
    app.viewer.say('');
  }
  await shows('a.jpg');
  expect(app.culling.rating('a.jpg').stars).toBe(0);
  app.viewer.handle({ kind: 'undo' });
  await vi.waitFor(() => expect(app.viewer.flash.text).toBe('Nothing to undo'));
});

test('a rating that filters the photo out moves on by one, not two', async () => {
  app.browser.setRatingFilter('unflagged', 0);
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  app.viewer.handle({ kind: 'toggleFlag', flag: 'reject' });
  await shows('b.jpg');
  expect(app.viewer.photos.map((p) => p.id)).toEqual(['b.jpg', 'd.jpg', 'e.jpg', 'f.jpg', 'g.jpg']);
});

test('turned with a key, the photo is loaded that way', async () => {
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  app.viewer.handle({ kind: 'rotate', clockwise: true });
  await vi.waitFor(() => expect(app.viewer.shown!.orientation).toBe(6));
});

test('Delete asks, moves the photo to the Recycle Bin and shows the next one', async () => {
  app.openPhoto('b.jpg');
  await shows('b.jpg');
  app.viewer.handle({ kind: 'moveToTrash' });
  await vi.waitFor(() => expect(app.question).not.toBeNull());
  app.question!.answer({ dontAskAgain: false });
  await shows('d.jpg');
  await vi.waitFor(() => expect(app.viewer.flash.text).toBe('Moved 1 photo to the Recycle Bin'));
  app.viewer.handle({ kind: 'undo' });
  await vi.waitFor(() => expect(app.viewer.photos.map((p) => p.id)).toContain('b.jpg'));
  expect(app.viewer.flash.text).toBe('Move to the Recycle Bin undone');
});

const CROP = { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 };
const readable = () => vi.spyOn(app.culling, 'orientationShown').mockImplementation(async (id) => app.culling.orientation(id) ?? 1);

test('the crop tool shows the whole photo; Enter keeps the crop and its turn, Esc drops them', async () => {
  readable();
  app.openPhoto('a.jpg');
  await shows('a.jpg');
  const { viewer } = app;
  viewer.handle({ kind: 'crop' });
  await vi.waitFor(() => expect(viewer.cropTool).not.toBeNull());
  viewer.handle({ kind: 'next' });
  viewer.handle({ kind: 'setStars', stars: 2 });
  expect([viewer.current!.id, app.culling.rating('a.jpg').stars]).toEqual(['a.jpg', 0]);
  viewer.handle({ kind: 'rotate', clockwise: true });
  await vi.waitFor(() => expect([viewer.shown!.orientation, viewer.showsToolsTurn]).toEqual([6, true]));
  viewer.handle({ kind: 'dismiss' });
  await vi.waitFor(() => expect(viewer.shown!.orientation).toBeUndefined());
  expect([viewer.isOpen, viewer.cropTool, app.culling.canUndo]).toEqual([true, null, false]);

  viewer.handle({ kind: 'crop' });
  await vi.waitFor(() => expect(viewer.cropTool).not.toBeNull());
  viewer.cropTool!.crop = CROP;
  viewer.cropTool!.turn(true);
  expect(viewer.enter()).toBe(true);
  await vi.waitFor(() => expect(viewer.cropTool).toBeNull());
  await vi.waitFor(() => expect(viewer.shown).toMatchObject({ orientation: 6, crop: CROP }));
  expect(viewer.flash.text).toBe('Cropped (RawBoy reads it too)');
  expect(viewer.enter()).toBe(false);
});

test('a slideshow goes on from the photo; Esc stops it before it closes the viewer', async () => {
  app.hosts.settings.set('viewer.slideshowSeconds', 1);
  app.openSlideshow('f.jpg');
  await shows('f.jpg');
  const { viewer } = app;
  expect([viewer.slideshow.isRunning, viewer.fades]).toEqual([true, true]);
  await vi.waitFor(() => expect(viewer.shown?.photo.id).toBe('g.jpg'), { timeout: 3000 });
  await vi.waitFor(() => expect(viewer.flash.text).toBe('End of the slideshow'), { timeout: 3000 });
  viewer.handle({ kind: 'first' });
  viewer.handle({ kind: 'toggleSlideshow' });
  viewer.handle({ kind: 'dismiss' });
  expect([viewer.isOpen, viewer.slideshow.isRunning, viewer.flash.text]).toEqual([true, false, 'Slideshow stopped']);
});
