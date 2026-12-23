import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { AppModel } from '../../src/ui/index.ts';
import { FakePictures } from '../imaging/fakes.ts';

const FOLDER = 'C:\\Photos';
let host: MemoryFileHost;
let pictures: FakePictures;
let app: AppModel;

beforeEach(async () => {
  host = new MemoryFileHost({ windows: true });
  await host.mkdir(FOLDER);
  for (const name of ['a.jpg', 'b.jpg', 'c.mp4', 'd.jpg', 'e.jpg', 'f.jpg']) await host.writeFileAtomic(`${FOLDER}\\${name}`, new Uint8Array(1));
  pictures = new FakePictures();
  pictures.size = { width: 6000, height: 3000 };
  const stored = new Map<string, string>();
  app = new AppModel({ files: host, pictures, settings: new LocalStorageSettings('', {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  }) });
  app.browser.sort = 'name';
  await app.browse(FOLDER);
});
afterEach(() => {
  app.dispose();
  expect(pictures.alive).toBe(0);
});

const panes = () => app.compare.panes.map(({ photo }) => photo.id);
const loaded = () => vi.waitFor(() => expect(app.compare.panes.every((pane) => pane.preview && !pane.isLoading)).toBe(true));

test('one photo is compared with the next picture, and the better one stays', async () => {
  app.openPhoto('b.jpg');
  app.viewer.handle({ kind: 'compare' });
  expect([app.viewer.isOpen, panes()]).toEqual([false, ['b.jpg', 'd.jpg']]);
  await loaded();
  const [left, right] = app.compare.panes;
  right.clicked();
  expect([panes(), app.compare.chosen]).toEqual([['e.jpg', 'd.jpg'], 1]);
  right.clicked();
  left.clicked();
  expect([panes(), app.compare.flash.text]).toEqual([['f.jpg', 'd.jpg'], 'That was the last photo']);
  app.compare.handle({ kind: 'dismiss' });
  expect([app.compare.isOpen, app.browser.anchor]).toEqual([false, 'f.jpg']);
});

test('the arrows change the challenger and pass over the chosen one', () => {
  app.openCompare(['b.jpg', 'd.jpg']);
  app.compare.handle({ kind: 'previous' });
  expect(panes()).toEqual(['b.jpg', 'a.jpg']);
  app.compare.handle({ kind: 'previous' });
  expect([panes(), app.compare.flash.text]).toEqual([['b.jpg', 'a.jpg'], 'That was the first photo']);
  app.compare.handle({ kind: 'next' });
  expect(panes()).toEqual(['b.jpg', 'd.jpg']);
});

test('with more, the choice moves, and ratings are for the chosen one', () => {
  app.openCompare(['a.jpg', 'b.jpg', 'c.mp4', 'd.jpg', 'e.jpg', 'f.jpg']);
  expect(panes()).toEqual(['a.jpg', 'b.jpg', 'd.jpg', 'e.jpg']);
  app.compare.handle({ kind: 'previous' });
  app.compare.handle({ kind: 'setStars', stars: 4 });
  expect([app.compare.chosen, app.culling.rating('e.jpg').stars, app.culling.rating('a.jpg').stars]).toEqual([3, 4, 0]);
  app.compare.panes[1].tapped();
  expect([app.compare.chosen, panes()]).toEqual([1, ['a.jpg', 'b.jpg', 'd.jpg', 'e.jpg']]);
});

test('zoomed in one, the others show the same place, and so does the next one to come', async () => {
  app.openCompare(['a.jpg', 'b.jpg']);
  await loaded();
  const [left, right] = app.compare.panes;
  for (const { zoom } of [left, right]) zoom.setArea({ x: 0, y: 0, width: 600, height: 600 }, 1);
  left.zoom.toggle({ x: 100, y: 300 });
  expect(right.zoom.devicePixels).toBeCloseTo(1);
  expect(right.zoom.frame).toEqual(left.zoom.frame);
  await vi.waitFor(() => expect([left.full, right.full].every(Boolean)).toBe(true));
  right.zoom.pan({ x: -50, y: 0 });
  expect(left.zoom.frame).toEqual(right.zoom.frame);
  app.compare.handle({ kind: 'next' });
  await loaded();
  expect([right.photo.id, right.zoom.frame]).toEqual(['d.jpg', left.zoom.frame]);
});

test('a photo that goes gives its place to the next, and with too few left it closes', async () => {
  app.openCompare(['b.jpg', 'd.jpg']);
  await host.recycle([`${FOLDER}\\d.jpg`]);
  await app.browser.reload();
  expect(panes()).toEqual(['b.jpg', 'e.jpg']);
  await host.recycle(['b.jpg', 'e.jpg', 'f.jpg'].map((name) => `${FOLDER}\\${name}`));
  await app.browser.reload();
  expect(app.compare.isOpen).toBe(false);
});

test('one picture alone isn’t compared', () => {
  app.openCompare(['f.jpg']);
  expect(app.compare.isOpen).toBe(false);
});
