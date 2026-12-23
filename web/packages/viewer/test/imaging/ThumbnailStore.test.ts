import { beforeEach, expect, test } from 'vitest';
import { ThumbnailStore, type ThumbnailSource } from '../../src/imaging/index.ts';
import { memoryHosts, raf } from './fakes.ts';

let hosts: ReturnType<typeof memoryHosts>;
let store: ThumbnailStore;
beforeEach(() => {
  hosts = memoryHosts();
  store = new ThumbnailStore(hosts, { atOnce: 2 });
});

const photo = (path: string, more: Partial<ThumbnailSource> = {}): ThumbnailSource =>
  ({ path, size: 10, modified: 1000, onlineOnly: false, ...more });
const requests = () => hosts.pictures.made.map((m) => m.request);

test('makes each once, and finds it on disk after a restart', async () => {
  const [a, b] = await Promise.all([store.thumbnail(photo('C:\\a.jpg')), store.thumbnail(photo('C:\\a.jpg'))]);
  expect(a).toBe(b);
  expect(store.cached(photo('C:\\a.jpg'))).toBe(a);
  expect(await (await fetch(a!.url)).text()).toBe('C:\\a.jpg');
  expect(hosts.pictures.made[0].key).toMatch(/^[0-9a-f]{32}$/);
  expect(await new ThumbnailStore(hosts).thumbnail(photo('C:\\a.jpg'))).not.toBe(null);
  expect(requests()).toEqual([{ maxPixels: 480 }]);
});

test('a changed file, another orientation and another crop get their own', async () => {
  const crop = { left: 0, top: 0, right: 0.5, bottom: 1 };
  for (const more of [{}, { size: 11 }, { modified: 1001 }, { orientation: 6 }, { crop }]) {
    await store.thumbnail(photo('C:\\a.jpg', more));
  }
  expect(new Set(hosts.pictures.made.map((m) => m.key)).size).toBe(5);
  expect(requests().slice(3)).toEqual([{ maxPixels: 480, orientation: 6 }, { maxPixels: 480, crop }]);
});

test('an online-only file is never read: it shows what was made before', async () => {
  await hosts.files.writeFileAtomic('C:\\a.raf', raf(1920, 1280));
  const online = photo('C:\\a.raf', { onlineOnly: true });
  expect(await store.thumbnail(online)).toBe(null);
  expect([hosts.files.reads, hosts.pictures.made]).toEqual([[], []]);
  await store.thumbnail(photo('C:\\a.raf'));
  expect(await new ThumbnailStore(hosts).thumbnail(online)).not.toBe(null);
});

test('takes the best picture there is', async () => {
  const system = { maxPixels: 480, system: true };
  for (const [name, bytes, expected] of [
    ['large.raf', raf(1920, 1280, 6), [{ maxPixels: 480, orientation: 6, part: { offset: 100, length: expect.any(Number) } }]],
    ['small.raf', raf(160, 120), [system, { maxPixels: 480, orientation: 1, part: expect.anything() }]],
    ['none.dng', new Uint8Array(64), [system]],
    ['clip.mp4', new Uint8Array(1), [system]],
  ] as const) {
    hosts.pictures.made.length = 0;
    hosts.pictures.fails = (_, request) => request.system === true;
    const path = `C:\\${name}`;
    await hosts.files.writeFileAtomic(path, bytes);
    const made = await store.thumbnail(photo(path, { size: bytes.length }));
    expect(requests(), name).toEqual(expected);
    expect(made === null, name).toBe(name.startsWith('none') || name.startsWith('clip'));
  }
});

test('a cell that leaves gives up its place; the newest goes first', async () => {
  // One at a time: of two that start together, either may be the first to have its key hashed.
  store = new ThumbnailStore(hosts, { atOnce: 1 });
  let go = () => {};
  hosts.pictures.hold = new Promise((resolve) => (go = resolve));
  const left = new AbortController();
  const all = ['1', '2', '3', '4', '5'].map((n) => store.thumbnail(photo(`C:\\${n}.jpg`), n === '4' ? left.signal : undefined));
  await expect.poll(() => hosts.pictures.made.length).toBe(1);
  left.abort();
  expect(await all[3]).toBe(null);
  go();
  await Promise.all(all);
  expect(hosts.pictures.made.map((m) => m.path.at(3))).toEqual(['1', '5', '3', '2']);
  // It comes back into view.
  expect(await store.thumbnail(photo('C:\\4.jpg'))).not.toBe(null);
});
