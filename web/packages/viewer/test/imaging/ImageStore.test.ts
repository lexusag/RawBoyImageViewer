import { beforeEach, expect, test, vi } from 'vitest';
import { ImageStore, type ImageKind, type PictureRequest } from '../../src/imaging/index.ts';
import { memoryHosts, raf } from './fakes.ts';

let hosts: ReturnType<typeof memoryHosts>;
beforeEach(() => void (hosts = memoryHosts()));

/** One picture of the fake. */
const COST = 100 * 50 * 4;

test('requests at the same time share one decode, and later ones find it', async () => {
  const store = new ImageStore(hosts, { previewPixels: 200 });
  const [a, b] = await Promise.all([store.image('C:\\a.jpg', 'preview'), store.image('C:\\a.jpg', 'preview')]);
  expect(a).toBe(b);
  expect(store.cached('C:\\a.jpg', 'preview')).toBe(a);
  expect(store.cached('C:\\a.jpg', 'full')).toBe(null);
  expect(hosts.pictures.asked).toEqual([{ path: 'C:\\a.jpg', request: { maxPixels: 200, orientation: undefined } }]);
  // Another orientation is another picture.
  await store.image('C:\\a.jpg', 'preview', 6);
  expect(hosts.pictures.asked.length).toBe(2);
});

test('drops the least recent over the budget, but frees only what nobody shows', async () => {
  const store = new ImageStore(hosts, { budget: 2 * COST });
  const shown = await store.image('C:\\1.jpg', 'preview');
  for (const name of ['2', '3', '4']) (await store.image(`C:\\${name}.jpg`, 'preview')).release();
  expect(store.cached('C:\\1.jpg', 'preview')).toBe(null);
  expect(hosts.pictures.alive).toBe(3);
  shown.release();
  expect(hosts.pictures.alive).toBe(2);
  store.clear();
  expect(hosts.pictures.alive).toBe(0);
});

test('keeps less when memory is short', async () => {
  const store = new ImageStore(hosts, { budget: 1_000_000_000 });
  const shown = await store.image('C:\\a.jpg', 'preview');
  (await store.image('C:\\b.jpg', 'preview')).release();
  expect(hosts.pictures.alive).toBe(2);
  store.saveMemory();
  expect(hosts.pictures.alive).toBe(1);
  expect(store.budget).toBe(500_000_000);
  for (let i = 0; i < 5; i++) store.saveMemory();
  expect(store.budget).toBe(200_000_000);
  shown.release();
});

test('a failure is told to everyone who waits, and tried again next time', async () => {
  const store = new ImageStore(hosts);
  hosts.pictures.fails = () => true;
  const both = [store.image('C:\\a.heic', 'preview'), store.image('C:\\a.heic', 'preview')];
  for (const one of both) await expect(one).rejects.toMatchObject({ code: 'unsupported' });
  hosts.pictures.fails = () => false;
  await store.image('C:\\a.heic', 'preview');
  expect(hosts.pictures.asked.length).toBe(2);
});

test('what is being decoded when the file or the screen changes is not kept', async () => {
  const store = new ImageStore(hosts, { previewPixels: 200 });
  for (const change of [() => store.forget('C:\\a.jpg'), () => store.setPreviewPixels(300)]) {
    const old = store.image('C:\\a.jpg', 'preview');
    change();
    const image = await old;
    expect(store.cached('C:\\a.jpg', 'preview')).toBe(null);
    expect(hosts.pictures.alive).toBe(1);
    image.release();
    expect(hosts.pictures.alive).toBe(0);
  }
  await store.image('C:\\a.jpg', 'preview');
  expect(hosts.pictures.asked.at(-1)!.request.maxPixels).toBe(300);
});

test('forgets every picture of one file', async () => {
  const store = new ImageStore(hosts);
  await store.image('C:\\a.jpg', 'preview');
  await store.image('C:\\a.jpg', 'full', 3);
  await store.image('C:\\b.jpg', 'preview');
  store.forget('C:\\a.jpg');
  expect([store.cached('C:\\a.jpg', 'preview'), store.cached('C:\\a.jpg', 'full', 3)]).toEqual([null, null]);
  expect(store.cached('C:\\b.jpg', 'preview')).not.toBe(null);
});

test('loads ahead in order, one at a time, passing over failures; the next plan replaces it', async () => {
  const store = new ImageStore(hosts);
  hosts.pictures.fails = (path) => path === 'C:\\2.jpg';
  const items = ['1', '2', '3'].map((name) => ({ path: `C:\\${name}.jpg` }));
  await store.prefetch(items);
  const asked = () => hosts.pictures.asked.map((a) => a.path.at(3));
  expect(asked()).toEqual(['1', '2', '3']);
  expect(hosts.pictures.alive).toBe(2);

  store.clear();
  let go = () => {};
  hosts.pictures.hold = new Promise((resolve) => (go = resolve));
  const first = store.prefetch(items);
  expect(asked()).toEqual(['1', '2', '3', '1']);
  const second = store.prefetch([{ path: 'C:\\9.jpg', orientation: 6 }]);
  go();
  await Promise.all([first, second]);
  expect(asked()).toEqual(['1', '2', '3', '1', '9']);
});

test('an image nobody wants any more is stopped, unless somebody else still does, and can be asked for again', async () => {
  const signals: AbortSignal[] = [];
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  const raws = {
    async develop(path: string, request: PictureRequest, signal?: AbortSignal) {
      signals.push(signal!);
      await held;
      signal!.throwIfAborted();
      return hosts.pictures.develop(path, request);
    },
  };
  const store = new ImageStore({ ...hosts, raws });
  const [first, second] = [new AbortController(), new AbortController()];
  const a = store.image('C:\\a.dng', 'developed', 1, first.signal);
  const b = store.image('C:\\a.dng', 'developed', 1, second.signal);
  first.abort();
  expect(signals.map((s) => s.aborted)).toEqual([false]);
  second.abort();
  expect(signals.map((s) => s.aborted)).toEqual([true]);
  // Wanted again before it has stopped.
  const again = store.image('C:\\a.dng', 'developed', 1);
  go();
  await expect(a).rejects.toThrow();
  await expect(b).rejects.toThrow();
  (await again).release();
  expect(signals.map((s) => s.aborted)).toEqual([true, false]);
  store.clear();
  expect(hosts.pictures.alive).toBe(0);
});

test('ahead, only the first raw is developed; the others show what is inside them', async () => {
  for (const name of ['1', '2', '3']) await hosts.files.writeFileAtomic(`C:\\${name}.dng`, new Uint8Array(64));
  await hosts.files.writeFileAtomic('C:\\4.raf', raf(6000, 4000));
  const store = new ImageStore({ ...hosts, raws: hosts.pictures });
  const asked = () => hosts.pictures.asked.map((a) => [a.path.at(3), a.request.developed ?? false]);
  const items = ['1.dng', '2.dng', '3.dng', '4.raf'].map((name) => ({ path: `C:\\${name}` }));
  await store.prefetch(items);
  expect(asked()).toEqual([['1', true], ['4', false]]);
  await store.prefetch(items.map((item) => ({ ...item, kind: 'developed' as const })));
  expect(asked().slice(2)).toEqual([['1', true]]);

  // Asked for while it is passed over, it is developed all the same.
  const ahead = store.prefetch(items.slice(1, 3).reverse());
  await ahead;
  const passing = store.prefetch(items.slice(0, 2));
  await vi.waitFor(() => expect(store.cached('C:\\1.dng', 'preview')?.release()).toBe(undefined));
  (await store.image('C:\\2.dng', 'preview')).release();
  await passing;
  expect(asked().at(-1)).toEqual(['2', true]);
});

test('a small JPEG of the camera stands in for a raw of known size, instead of developing it', async () => {
  const { files, pictures } = hosts;
  // IFD0: a 1616 × 1080 JPEG at 200 and the EXIF IFD, which says 6000 × 4000.
  const file = (exif: boolean) => {
    const bytes = new Uint8Array(400);
    const view = new DataView(bytes.buffer);
    const ifd = (at: number, entries: number[][]) => {
      view.setUint16(at, entries.length, true);
      entries.forEach(([tag, value], i) => {
        view.setUint16(at + 2 + i * 12, tag, true);
        view.setUint16(at + 4 + i * 12, 4, true);
        view.setUint32(at + 6 + i * 12, 1, true);
        view.setUint32(at + 10 + i * 12, value, true);
      });
    };
    bytes.set([0x49, 0x49, 42, 0, 8]);
    ifd(8, [[274, 8], [513, 200], [514, 150], ...(exif ? [[0x8769, 100]] : [])]);
    ifd(100, [[0xa002, 6000], [0xa003, 4000]]);
    bytes.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1080 >> 8, 1080 & 255, 1616 >> 8, 1616 & 255, 3], 200);
    return bytes;
  };
  await files.writeFileAtomic('C:\\a.arw', file(true));
  await files.writeFileAtomic('C:\\b.arw', file(false));
  const store = new ImageStore({ ...hosts, raws: pictures });
  const a = await store.image('C:\\a.arw', 'preview');
  expect(pictures.asked.at(-1)!.request).toEqual({ part: { offset: 200, length: 150 }, maxPixels: 3840, orientation: 8 });
  // Upright, as the picture is.
  expect([a.standsIn, a.isFullResolution, a.fullSize]).toEqual([true, false, { width: 4000, height: 6000 }]);
  // Zooming in would end at the JPEG's pixels.
  expect((await store.image('C:\\b.arw', 'preview')).standsIn).toBe(false);
  expect(pictures.asked.at(-1)!.request).toEqual({ developed: true, maxPixels: 3840 });
});

test("shows the camera's JPEG of a raw where it is large enough", async () => {
  const { files, pictures } = hosts;
  await files.writeFileAtomic('C:\\large.raf', raf(6000, 4000, 8));
  await files.writeFileAtomic('C:\\small.raf', raf(1920, 1280));
  await files.writeFileAtomic('C:\\none.dng', new Uint8Array(64));
  const store = new ImageStore({ ...hosts, raws: pictures }, { previewPixels: 3840 });
  const last = async (path: string, kind: ImageKind, orientation?: number) => {
    await store.image(path, kind, orientation);
    return pictures.asked.at(-1)!.request;
  };
  const part = { offset: 100, length: expect.any(Number) };
  // The JPEG's own orientation, unless a sidecar has one.
  expect(await last('C:\\large.raf', 'preview')).toEqual({ part, maxPixels: 3840, orientation: 8 });
  expect(await last('C:\\large.raf', 'preview', 3)).toEqual({ part, maxPixels: 3840, orientation: 3 });
  // So it stays when zoomed in: nothing is developed.
  expect(await last('C:\\large.raf', 'full')).toEqual({ part, orientation: 8 });
  expect(await last('C:\\large.raf', 'full', 3)).toEqual({ part, orientation: 3 });
  expect(store.cached('C:\\large.raf', 'full')!.isDeveloped).toBe(false);
  expect(await last('C:\\large.raf', 'developedFull')).toEqual({ developed: true });
  expect(await last('C:\\small.raf', 'full')).toEqual({ developed: true });
  expect(store.cached('C:\\small.raf', 'full')!.isDeveloped).toBe(true);
  expect(await last('C:\\small.raf', 'preview')).toEqual({ developed: true, maxPixels: 3840 });
  expect(await last('C:\\none.dng', 'preview')).toEqual({ developed: true, maxPixels: 3840 });

  // On a small screen, less is enough.
  store.setPreviewPixels(1920);
  expect(await last('C:\\small.raf', 'preview')).toEqual({ part, maxPixels: 1920, orientation: 1 });

  // Nothing develops raws: what picture there is.
  const alone = new ImageStore(hosts);
  await alone.image('C:\\small.raf', 'preview');
  expect(pictures.asked.at(-1)!.request).toEqual({ part, maxPixels: 3840, orientation: 1 });
  await alone.image('C:\\small.raf', 'full');
  expect(pictures.asked.at(-1)!.request).toEqual({ part, orientation: 1 });
  await expect(alone.image('C:\\none.dng', 'preview')).rejects.toMatchObject({ code: 'unsupported' });
  await expect(alone.image('C:\\large.raf', 'developed')).rejects.toMatchObject({ code: 'unsupported' });
});

test("a picture only the app can decode comes before developing, if it is large enough", async () => {
  const { files, pictures } = hosts;
  for (const name of ['large.raf', 'jxl.dng', 'tiny.dng']) await files.writeFileAtomic(`C:\\${name}`, name === 'large.raf' ? raf(6000, 4000) : new Uint8Array(64));
  const asked: string[] = [];
  const raws = {
    develop: pictures.develop.bind(pictures),
    async preview(path: string, request: PictureRequest) {
      asked.push(path);
      if (path.endsWith('tiny.dng')) return { ...(await pictures.decode(path, request)), fullWidth: 1024, fullHeight: 683 };
      return { ...(await pictures.decode(path, request)), fullWidth: 6000, fullHeight: 4000 };
    },
  };
  const store = new ImageStore({ ...hosts, raws }, { previewPixels: 3840 });
  const last = async (path: string) => {
    (await store.image(path, 'preview')).release();
    return pictures.asked.at(-1)!.request;
  };
  expect(await last('C:\\large.raf')).toMatchObject({ part: expect.anything() });
  expect(asked).toEqual([]);
  expect(await last('C:\\jxl.dng')).toEqual({ maxPixels: 3840 });
  expect(await last('C:\\tiny.dng')).toEqual({ developed: true, maxPixels: 3840 });
  store.clear();
  expect(pictures.alive).toBe(0);
});

test('knows whether every pixel is there', async () => {
  const store = new ImageStore(hosts);
  expect((await store.image('C:\\a.jpg', 'preview')).isFullResolution).toBe(true);
  hosts.pictures.size = { width: 6000, height: 3000 };
  const small = await store.image('C:\\b.jpg', 'preview');
  expect([small.isFullResolution, small.fullSize]).toEqual([false, { width: 6000, height: 3000 }]);
});
