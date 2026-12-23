import { invoke } from '@tauri-apps/api/core';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { SharedBuffers, TauriCrashReports, TauriFileHost, TauriPictures, TauriShellHost, type SharedRef } from '../../src/host-tauri/index.ts';
import { fileHostContract } from '../../src/host/contract.ts';
import { LocalStorageSettings } from '../../src/host/index.ts';
import { ExportOptions, ImageStore, ThumbnailStore, type PictureRequest } from '../../src/imaging/index.ts';
import { EmbeddedPreviews, XmpSidecar } from '../../src/kit/index.ts';
import { AppModel, BrowserRoot } from '../../src/ui/index.ts';
import { runAll } from './tinyVitest.ts';

const host = new TauriFileHost();
const shell = new TauriShellHost();
const shared = new SharedBuffers();
const pictures = new TauriPictures(shared);
const newFolder = () => invoke<string>('test_folder');

fileHostContract('TauriFileHost', async () => ({ host, folder: await newFolder() }));

test('the page is cross-origin isolated, as the apps are', () => {
  expect(crossOriginIsolated).toBe(true);
});

test('file URLs work in <img>', async () => {
  const canvas = new OffscreenCanvas(3, 2);
  canvas.getContext('2d');
  const png = await (await canvas.convertToBlob()).arrayBuffer();
  const path = host.paths.join(await newFolder(), 'Київ #1 100%.png');
  await host.writeFileAtomic(path, new Uint8Array(png));
  const image = new Image();
  image.src = (await host.fileUrl(path)).url;
  await image.decode();
  expect([image.naturalWidth, image.naturalHeight]).toEqual([3, 2]);
});

test('file URLs give ranges', async () => {
  const path = host.paths.join(await newFolder(), 'a.bin');
  await host.writeFileAtomic(path, new TextEncoder().encode('0123456789') as Uint8Array<ArrayBuffer>);
  const { url } = await host.fileUrl(path);
  const get = async (range: string) => {
    const answer = await fetch(url, { headers: { Range: range } });
    return [answer.status, await answer.text()];
  };
  expect(await get('bytes=2-4')).toEqual([206, '234']);
  expect(await get('bytes=7-')).toEqual([206, '789']);
  expect(await get('bytes=-2')).toEqual([206, '89']);
  expect(await get('bytes=10-')).toEqual([416, '']);
});

test('large files come through whole', async () => {
  const path = host.paths.join(await newFolder(), 'large.bin');
  const bytes = new Uint8Array(50 << 20);
  for (let i = 0; i < bytes.length; i += 4093) bytes[i] = i % 251;
  const time = async <T>(what: string, work: Promise<T>) => {
    const start = performance.now();
    const result = await work;
    await report(`     50 MB, ${what}: ${Math.round(performance.now() - start)} ms`);
    return result;
  };
  const same = (b: Uint8Array) => b.length === bytes.length && b.every((v, i) => v === bytes[i]);
  await time('write', host.writeFileAtomic(path, bytes));
  expect(same(await time('readFile', host.readFile(path)))).toBe(true);
  const { url } = await host.fileUrl(path);
  const fetched = await time('fetch of its URL', fetch(url).then((r) => r.arrayBuffer()));
  expect(same(new Uint8Array(fetched))).toBe(true);
});

const share = (length: number) => invoke<{ bytes: SharedRef; ms: number }>('share', { length });

test('shared memory arrives as it was written, without a copy', async () => {
  const length = 300 << 20;
  await share(1 << 20).then(async ({ bytes }) => shared.release(await shared.take(bytes)));
  const { bytes, ms } = await share(length);
  const start = performance.now();
  const buffer = await shared.take(bytes);
  await report(`     300 MB: ${ms.toFixed(1)} ms in the app, then ${(performance.now() - start).toFixed(1)} ms in the page`);
  expect(buffer.byteLength).toBe(length);
  const seen = new Uint8Array(buffer);
  let wrong = 0;
  for (let i = 0; i < length; i += 4093) if (seen[i] !== i % 251 || seen[i + 1] !== 0) wrong++;
  expect(wrong).toBe(0);
  // Writing is allowed: in read-only memory it would end the page.
  seen[0] = 7;
  shared.release(buffer);
  expect(buffer.byteLength).toBe(0);
});

test('shared memory is given back', async () => {
  const before = await invoke<number>('memory_in_use');
  // 12.5 GB each way.
  for (let i = 0; i < 200; i++) {
    const { bytes } = await share(64 << 20);
    shared.release(await shared.take(bytes));
    await invoke('share_and_drop', { length: 64 << 20 });
  }
  const more = async () => (await invoke<number>('memory_in_use')) - before;
  await expect.poll(async () => (await more()) < 1024, { timeout: 5000 }).toBe(true);
  await report(`     after 400 times 64 MB, ${Math.round(await more())} MB more in use`);
  // What a page that only forgets them costs: the collector frees them when it likes.
  let most = 0;
  for (let i = 0; i < 60; i++) {
    await shared.take((await share(64 << 20)).bytes);
    most = Math.max(most, await more());
  }
  await report(`     60 times 64 MB without release: up to ${Math.round(most)} MB more in use, ${Math.round(await more())} at the end`);
  await expect(share(0)).rejects.toMatchObject({ code: 'invalid' });
});

/** What [paint] draws, as a JPEG. */
async function jpeg(width: number, height: number, paint: (context: OffscreenCanvasRenderingContext2D) => void, colorSpace: PredefinedColorSpace = 'srgb') {
  const canvas = new OffscreenCanvas(width, height);
  paint(canvas.getContext('2d', { colorSpace })!);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
}

/** The colour at [x], [y] (fractions) of the photo at [path], and the picture's sizes. */
async function decoded(path: string, request: PictureRequest, x: number, y: number) {
  const picture = await pictures.decode(path, request);
  const { width, height, fullWidth, fullHeight } = picture;
  const at = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
  const colour = [...(picture.pixels as Uint8Array).subarray(at, at + 4)];
  picture.release();
  return { size: [width, height, fullWidth, fullHeight], colour };
}
const alike = (a: number[], b: number[], most: number) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= most);

test("Windows' codecs decode a photo upright, small and in sRGB", async () => {
  const path = host.paths.join(await newFolder(), 'Київ 1.jpg');
  // Red in the top left corner, on grey.
  const bytes = await jpeg(1200, 800, (c) => {
    c.fillStyle = 'rgb(100 100 100)';
    c.fillRect(0, 0, 1200, 800);
    c.fillStyle = 'rgb(200 30 30)';
    c.fillRect(0, 0, 600, 400);
  });
  await host.writeFileAtomic(path, EmbeddedPreviews.withOrientation(bytes, 6));
  const own = await decoded(path, { maxPixels: 300 }, 0.75, 0.25);
  expect(own.size).toEqual([200, 300, 800, 1200]);
  expect(alike(own.colour, [200, 30, 30, 255], 6)).toBe(true);
  const asStored = await decoded(path, { orientation: 1 }, 0.25, 0.25);
  expect(asStored.size).toEqual([1200, 800, 1200, 800]);
  expect(alike(asStored.colour, [200, 30, 30, 255], 6)).toBe(true);

  // The same colour, written in Display P3's numbers.
  const p3 = await jpeg(64, 64, (c) => {
    c.fillStyle = 'rgb(200 80 60)';
    c.fillRect(0, 0, 64, 64);
  }, 'display-p3');
  await host.writeFileAtomic(path, p3);
  const { colour } = await decoded(path, {}, 0.5, 0.5);
  await report(`     rgb(200 80 60) from a Display P3 JPEG: ${colour.join(' ')}`);
  expect(alike(colour, [200, 80, 60, 255], 6)).toBe(true);

  await host.writeFileAtomic(path, new Uint8Array(100));
  await expect(pictures.decode(path, {})).rejects.toMatchObject({ code: 'unsupported' });
});

test('a folder of 24 MP photos: previews, then thumbnails, then thumbnails from the disk', async () => {
  const count = 50;
  const folder = await newFolder();
  // Leaves and grass are the hardest: noise in blocks of 4 pixels.
  const noise = await jpeg(6000, 4000, (c) => {
    const tile = new ImageData(256, 256);
    let seed = 1;
    for (let i = 0; i < 256 * 256; i++) {
      seed = (seed * 48271) % 2147483647;
      tile.data.set([seed & 255, (seed >> 8) & 255, (seed >> 16) & 255, 255], i * 4);
    }
    const small = new OffscreenCanvas(256, 256);
    small.getContext('2d')!.putImageData(tile, 0, 0);
    c.scale(4, 4);
    c.fillStyle = c.createPattern(small, 'repeat')!;
    c.fillRect(0, 0, 1500, 1000);
  });
  const paths = Array.from({ length: count }, (_, i) => host.paths.join(folder, `IMG_${i}.jpg`));
  for (const path of paths) await host.writeFileAtomic(path, noise);
  const time = async (what: string, work: () => Promise<unknown>) => {
    const start = performance.now();
    await work();
    const ms = performance.now() - start;
    await report(`     ${what}: ${Math.round(ms)} ms, ${(ms / count).toFixed(1)} each`);
  };

  const store = new ImageStore({ files: host, pictures }, { budget: 200_000_000, previewPixels: 2560 });
  await time(`${count} previews of ${(noise.length / 1e6).toFixed(1)} MB, one after another`, () => store.prefetch(paths.map((path) => ({ path }))));
  const last = store.cached(paths[count - 1], 'preview')!;
  expect([last.width, last.height, last.isFullResolution, last.pixels instanceof Uint8Array && last.pixels.length]).toEqual([2560, 1707, false, 2560 * 1707 * 4]);
  last.release();
  store.clear();

  await pictures.clearThumbnailCache();
  const all = () => {
    const thumbnails = new ThumbnailStore({ files: host, pictures });
    return Promise.all(paths.map((path) => thumbnails.thumbnail({ path, size: noise.length, modified: 1, onlineOnly: false })));
  };
  await time(`${count} thumbnails made`, all);
  expect((await pictures.thumbnailCacheSize()) > count * 1000).toBe(true);
  let made: Awaited<ReturnType<typeof all>> = [];
  await time(`${count} thumbnails from the disk`, async () => (made = await all()));
  const image = new Image();
  image.src = made[count - 1]!.url;
  await image.decode();
  expect([image.naturalWidth, image.naturalHeight]).toEqual([480, 320]);

  const key = 'fedcba9876543210';
  await pictures.keepThumbnail(key, new Blob([noise.subarray(0, 1000)]));
  expect((await pictures.cachedThumbnail(key))!.size).toBe(1000);

  await pictures.limitThumbnailCache(0);
  expect(await pictures.thumbnailCacheSize()).toBe(0);
  await pictures.limitThumbnailCache(1e9);
  // Not every Windows makes its own (servers may not), so it is only told.
  const own = await pictures.makeThumbnail(paths[0], '0123456789abcdef', { maxPixels: 480, system: true }).then((b) => `${b.size} bytes`, String);
  await report(`     Windows' own thumbnail: ${own}`);
});

test('shows a file in Explorer', async () => {
  const folder = await newFolder();
  const path = host.paths.join(folder, 'a, b.jpg');
  await expect(host.reveal(path)).rejects.toMatchObject({ code: 'notFound' });
  await host.writeFileAtomic(path, new Uint8Array(1));
  await host.reveal(path);
});

test('refuses paths that are not absolute', async () => {
  for (const path of ['', 'a.jpg', '..\\a.jpg', '\\\\.\\PhysicalDrive0']) {
    await expect(host.stat(path)).rejects.toMatchObject({ name: 'HostError', code: 'invalid' });
    await expect(host.writeFileAtomic(path, new Uint8Array(1))).rejects.toMatchObject({ code: 'invalid' });
  }
});

test('the photo browser shows a folder, a large preview, and what changes', async () => {
  const folder = await newFolder();
  const photo = await jpeg(1200, 800, (c) => {
    c.fillStyle = 'rgb(200 30 30)';
    c.fillRect(0, 0, 1200, 800);
  });
  const count = 1000;
  for (let i = 0; i < count; i++) await host.writeFileAtomic(host.paths.join(folder, `IMG_${1000 + i}.jpg`), photo);
  const refused: string[] = [];
  const onRefused = (e: SecurityPolicyViolationEvent) => refused.push(`${e.violatedDirective}: ${e.blockedURI}`);
  document.addEventListener('securitypolicyviolation', onRefused);
  const page = document.createElement('div');
  page.style.cssText = 'position: fixed; inset: 0; width: 1200px; height: 800px';
  document.body.append(page);
  const app = new AppModel({ files: host, pictures, shell, settings: new LocalStorageSettings('contract.') });
  app.browser.showPreview = true;
  const root = createRoot(page);
  root.render(createElement(BrowserRoot, { app }));

  const start = performance.now();
  const since = () => `${Math.round(performance.now() - start)} ms`;
  await app.browse(folder);
  const listed = since();
  const cells = () => [...page.querySelectorAll('.rbv-cell')];
  const isShown = (cell: Element) => (cell.querySelector('img')?.naturalWidth ?? 0) > 0;
  await expect.poll(() => cells().length > 3 && cells().every(isShown), { timeout: 20000 }).toBe(true);
  await report(`     ${count} photos listed after ${listed}, the first ${cells().length} thumbnails there after ${since()}`);
  await expect.poll(() => page.querySelector('canvas')?.width, { timeout: 5000 }).toBe(1200);
  const [red] = page.querySelector('canvas')!.getContext('2d')!.getImageData(600, 400, 1, 1).data;
  expect(Math.abs(red - 200) < 6).toBe(true);

  await expect.poll(() => app.browser.isReadingDates, { timeout: 20000 }).toBe(false);
  await report(`     dates read after ${since()}`);
  await host.mkdir(host.paths.join(folder, 'New'));
  await host.writeFileAtomic(host.paths.join(folder, 'IMG_0001.jpg'), photo);
  await expect.poll(() => page.textContent!.includes(`${count + 1} photos`), { timeout: 5000 }).toBe(true);
  expect(app.browser.subfolders.map((path) => host.paths.name(path))).toEqual(['New']);

  root.unmount();
  app.dispose();
  page.remove();
  document.removeEventListener('securitypolicyviolation', onRefused);
  expect(refused).toEqual([]);
});

test('the viewer fills the display with a photo, and gives the window back', async () => {
  const folder = await newFolder();
  const colours = [[200, 30, 30], [30, 160, 60], [40, 60, 200]];
  for (const [i, [r, g, b]] of colours.entries()) {
    const path = host.paths.join(folder, `IMG_${i}.jpg`);
    await host.writeFileAtomic(path, await jpeg(6000, 4000, (c) => {
      c.fillStyle = `rgb(${r} ${g} ${b})`;
      c.fillRect(0, 0, 6000, 4000);
    }));
  }
  const refused: string[] = [];
  const onRefused = (e: SecurityPolicyViolationEvent) => refused.push(`${e.violatedDirective}: ${e.blockedURI}`);
  document.addEventListener('securitypolicyviolation', onRefused);
  const page = document.createElement('div');
  page.style.cssText = 'position: fixed; inset: 0';
  document.body.append(page);
  const app = new AppModel({ files: host, pictures, shell, settings: new LocalStorageSettings('contract.') });
  const root = createRoot(page);
  root.render(createElement(BrowserRoot, { app }));
  await app.browse(folder);
  const before = innerWidth;

  const { viewer } = app;
  const canvas = () => page.querySelector<HTMLCanvasElement>('.rbv-viewer canvas');
  /** Whether the middle of the photo on the screen has the colour of photo [i]. */
  const shows = (i: number) => new Promise<boolean>((resolve) => {
    if (!canvas()?.width) return resolve(false);
    viewer.zoom.onChange?.();
    // After the viewer's own drawing in this frame: later the picture is the display's.
    requestAnimationFrame(() => {
      const copy = new OffscreenCanvas(1, 1).getContext('2d')!;
      copy.drawImage(canvas()!, -canvas()!.width / 2, -canvas()!.height / 2);
      resolve(alike([...copy.getImageData(0, 0, 1, 1).data], [...colours[i], 255], 6));
    });
  });
  const time = async (what: string, until: () => unknown) => {
    const start = performance.now();
    await expect.poll(until, { timeout: 10000 }).toBe(true);
    await report(`     ${what}: ${Math.round(performance.now() - start)} ms`);
  };
  app.openPhoto(app.browser.photos[0].id);
  await time('24 MP photo on the screen', () => shows(0));
  const displays = await shell.windows.displays();
  await time('the whole display', () => displays.some((d) => canvas()!.width === d.width && canvas()!.height === d.height));
  viewer.handle({ kind: 'next' });
  await time('the next one', () => shows(1));
  viewer.handle({ kind: 'toggleZoom' });
  await time('all its pixels', async () => viewer.full?.width === 6000 && (await shows(1)));
  page.querySelector('.rbv-viewer canvas')!.setAttribute('data-band', 'next');
  // Pinned: a key opens one at a time.
  const togglePins = () => (['left', 'top', 'right'] as const).forEach((edge) => viewer.handle({ kind: 'togglePin', edge }));
  togglePins();
  await expect.poll(() => page.querySelectorAll('.rbv-panel[data-shown=true]').length, { timeout: 2000 }).toBe(3);
  await expect.poll(() => page.querySelectorAll('.rbv-histogram path').length, { timeout: 2000 }).toBe(3);
  togglePins();

  viewer.close();
  await expect.poll(() => canvas(), { timeout: 2000 }).toBe(null);
  await expect.poll(() => innerWidth === before, { timeout: 5000 }).toBe(true);
  expect(await shell.windows.isFullScreen()).toBe(false);
  expect([...app.browser.selection]).toEqual(['IMG_1.jpg']);
  root.unmount();
  app.dispose();
  page.remove();
  document.removeEventListener('securitypolicyviolation', onRefused);
  expect(refused).toEqual([]);
});

test('culling: ratings beside the photos, rejects to _bin, photos to the Recycle Bin, and all of it undone', async () => {
  const folder = await newFolder();
  const photo = await jpeg(60, 40, (c) => c.fillRect(0, 0, 60, 40));
  for (const name of ['a.jpg', 'Київ.jpg', 'c.jpg', 'c.dng']) await host.writeFileAtomic(host.paths.join(folder, name), photo);
  const app = new AppModel({ files: host, pictures, shell, settings: new LocalStorageSettings('contract.') });
  const { culling, browser } = app;
  await app.browse(folder);
  const files = async (path = folder) => (await host.listFolder(path)).filter((e) => e.kind === 'file').map((e) => e.name).sort();
  const sidecar = async (name: string) => new TextDecoder().decode(await host.readFile(host.paths.join(folder, name)));
  const all = ['a.jpg', 'a.xmp', 'c.dng', 'c.jpg', 'c.xmp', 'Київ.jpg', 'Київ.xmp'].sort();

  culling.setStars(['a.jpg'], 4);
  culling.toggleFlag(['Київ.jpg'], 'pick');
  culling.toggleFlag(['c.dng'], 'reject');
  await culling.rotate(['a.jpg'], true);
  await expect.poll(async () => (await files()).join(), { timeout: 5000 }).toBe(all.join());
  await culling.finishWrites();
  expect(await sidecar('a.xmp')).toBe(XmpSidecar.writeOrientation(XmpSidecar.write(null, { stars: 4, flag: null }), 6));
  expect(await sidecar('Київ.xmp')).toBe(XmpSidecar.write(null, { stars: 0, flag: 'pick' }));

  await culling.moveRejectsToBin(() => browser.visible);
  expect(culling.message).toBe('Moved 1 reject to _bin');
  expect(await files(host.paths.join(folder, '_bin'))).toEqual(['c.dng', 'c.jpg', 'c.xmp']);
  expect(browser.photos.length).toBe(2);
  await app.undo();
  expect(await files()).toEqual(all);

  const start = performance.now();
  const recycled = app.recycle(['Київ.jpg', 'c.dng']);
  await expect.poll(() => app.question !== null, { timeout: 5000 }).toBe(true);
  app.question!.answer({ dontAskAgain: false });
  await recycled;
  expect(culling.message).toBe('Moved 2 photos to the Recycle Bin');
  await report(`     2 photos, 5 files, to the Recycle Bin: ${Math.round(performance.now() - start)} ms`);
  expect(await files()).toEqual(['a.jpg', 'a.xmp']);
  await app.undo();
  expect(await files()).toEqual(all);
  await expect.poll(() => culling.rating('c.dng').flag, { timeout: 5000 }).toBe('reject');

  // Another app rates it: once ours are no longer its news.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  await host.writeFileAtomic(host.paths.join(folder, 'a.xmp'), new TextEncoder().encode(XmpSidecar.write(null, { stars: 1, flag: null })));
  await expect.poll(() => culling.rating('a.jpg').stars, { timeout: 5000 }).toBe(1);
  app.dispose();
});

test('the crash report has the last steps and errors, and is a file', async () => {
  const crashes = new TauriCrashReports();
  await crashes.markSeen();
  crashes.note('Opened Київ 1.jpg');
  crashes.error('An error in the page', 'Error: no such photo\n    at main.ts:1:1');
  await expect.poll(async () => (await crashes.report()).text.includes('Error: no such photo'), { timeout: 5000 }).toBe(true);
  const { path, text } = await crashes.report();
  expect(text.includes('Opened Київ 1.jpg')).toBe(true);
  expect((await host.stat(path)).kind).toBe('file');
  // The app went on, so there is nothing to tell.
  expect(await crashes.unseen()).toBe(null);
  await report(text.split('\n').slice(0, 2).map((line) => `     ${line}`).join('\n'));
});

test('dialogs give nothing when cancelled', async () => {
  const cancelled = async <T>(dialog: Promise<T>) => {
    expect(await invoke('cancel_dialog')).toBe(true);
    return dialog;
  };
  expect(await cancelled(shell.pickFolder())).toBe(null);
  expect(await cancelled(shell.pickSaveFolder())).toBe(null);
  const filters = [{ name: 'Photos', extensions: ['dng', 'cr3'] }];
  expect(await cancelled(shell.pickFiles(filters, { multiple: true }))).toEqual([]);
});

test('files go on the clipboard', async () => {
  const folder = await newFolder();
  const paths = ['Київ 1.jpg', 'b.jpg'].map((name) => host.paths.join(folder, name));
  await expect(shell.copyFilesToClipboard(paths)).rejects.toMatchObject({ code: 'notFound' });
  for (const path of paths) await host.writeFileAtomic(path, new Uint8Array(1));
  await shell.copyFilesToClipboard(paths);
  expect(await invoke('files_on_clipboard')).toEqual(paths);
  expect(await shell.filesOnClipboard()).toEqual(paths);
});

test('programs and scripts aren’t opened, and there are programs for a text file', async () => {
  const folder = await newFolder();
  for (const name of ['a.exe', 'a.cmd', 'a.ps1', 'a.lnk', 'a.txt']) await host.writeFileAtomic(host.paths.join(folder, name), new Uint8Array(1));
  for (const name of ['a.exe', 'a.cmd', 'a.ps1', 'a.lnk']) {
    await expect(shell.openFiles([host.paths.join(folder, name)])).rejects.toMatchObject({ code: 'denied' });
  }
  await expect(shell.openFiles([host.paths.join(folder, 'none.jpg')])).rejects.toMatchObject({ code: 'notFound' });
  const text = host.paths.join(folder, 'a.txt');
  const apps = await shell.appsFor(text);
  await report(`     .txt opens with ${apps.map((app) => app.name).join(', ')}`);
  expect(apps.length).toBeGreaterThan(0);
  await expect(shell.openFilesWith([text], 'no such program')).rejects.toMatchObject({ code: 'io' });
});

test('nothing is dragged once the mouse button is up', async () => {
  const folder = await newFolder();
  const path = host.paths.join(folder, 'a.jpg');
  await host.writeFileAtomic(path, new Uint8Array(1));
  await shell.dragFiles([path]);
  await expect(shell.dragFiles([host.paths.join(folder, 'none.jpg')])).rejects.toMatchObject({ code: 'notFound' });
});

test('exports, copies and moves photos on a real disk, and undoes the move', async () => {
  const folder = await newFolder();
  const photo = await jpeg(60, 40, (c) => c.fillRect(0, 0, 60, 40));
  for (const name of ['a.jpg', 'b.jpg']) await host.writeFileAtomic(host.paths.join(folder, name), photo);
  const app = new AppModel({ files: host, pictures, shell, settings: new LocalStorageSettings('contract.') });
  await app.browse(folder);
  const names = async (at = folder) => (await host.listFolder(at)).map((e) => e.name).sort();
  const web = host.paths.join(folder, 'Web');
  await app.actions.startExport(
    { photos: app.browser.visible.map((p) => ({ photo: p })), folders: [] }, { ...ExportOptions.defaults, longEdge: 30, nameSuffix: '_web' },
    { kind: 'sub', name: 'Web' },
  );
  expect(app.actions.exporting?.text).toBe('Exported 2 photos to Web');
  expect(await names(web)).toEqual(['a_web.jpg', 'b_web.jpg']);
  const small = await createImageBitmap(new Blob([await host.readFile(host.paths.join(web, 'a_web.jpg'))]));
  expect([small.width, small.height]).toEqual([30, 20]);
  app.browser.selectAmong(['a.jpg']);
  await app.actions.sendTo('copy', web);
  expect(await names(web)).toEqual(['a.jpg', 'a_web.jpg', 'b_web.jpg']);
  await app.undo();
  expect(await names(web)).toEqual(['a_web.jpg', 'b_web.jpg']);
  await app.actions.sendTo('move', web);
  expect(await names()).toEqual(['Web', 'b.jpg']);
  await app.undo();
  expect(await names()).toEqual(['Web', 'a.jpg', 'b.jpg']);
  app.dispose();
});

test('only web pages open in the browser', async () => {
  for (const url of ['http://example.com', 'file:///C:/Windows/notepad.exe', 'C:\\Windows\\notepad.exe', 'ms-settings:', '']) {
    await expect(shell.openExternal(url)).rejects.toMatchObject({ code: 'invalid' });
  }
});

test('a second start hands over what it should open', async () => {
  const folder = await newFolder();
  const path = host.paths.join(folder, 'Київ 1.raf');
  await host.writeFileAtomic(path, new Uint8Array(1));
  const heard: unknown[] = [];
  const stop = shell.onOpenPaths((paths, options) => heard.push([paths, options]));
  expect(await invoke('start_again', { folder, args: ['Київ 1.raf', 'none.raf'] })).toBe(0);
  expect(await invoke('start_again', { folder, args: ['--auto', path, '--import-as', 'film'] })).toBe(0);
  await expect.poll(() => heard.length, { timeout: 5000 }).toBe(2);
  expect(heard).toEqual([[[path], {}], [[], { auto: [path], 'import-as': ['film'] }]]);
  stop();
});

test('the window fills the display and comes back', async () => {
  const displays = await shell.windows.displays();
  expect(displays.length).toBeGreaterThan(0);
  expect(displays[0].width).toBeGreaterThan(0);
  const before = [innerWidth, innerHeight];
  await shell.windows.enterFullScreen();
  expect(await shell.windows.isFullScreen()).toBe(true);
  const filled = () => displays.some((d) => Math.round(innerWidth * devicePixelRatio) === d.width);
  await expect.poll(filled, { timeout: 5000 }).toBe(true);
  await shell.windows.leaveFullScreen();
  expect(await shell.windows.isFullScreen()).toBe(false);
  await expect.poll(() => innerWidth === before[0] && innerHeight === before[1], { timeout: 5000 }).toBe(true);
});

test('a menu bar takes its place above the page', async () => {
  const before = innerHeight;
  await shell.setMenu(
    [
      {
        label: '&File',
        items: [
          { id: 'open', label: '&Open…', keys: 'Ctrl+O' },
          { separator: true },
          { label: '&More', items: [{ id: 'grid', label: '&Grid', checked: true, enabled: false }] },
        ],
      },
    ],
    () => {},
  );
  await expect.poll(() => innerHeight < before, { timeout: 5000 }).toBe(true);
  await shell.updateMenu({ open: { enabled: false }, grid: { checked: false, enabled: true }, none: { enabled: true } });
  await shell.setMenu([], () => {});
  await expect.poll(() => innerHeight === before, { timeout: 5000 }).toBe(true);
});

test('progress and notifications are taken', async () => {
  await shell.setProgress(0.5);
  await shell.setProgress(null);
  await shell.notify('Contract <test>', '2 photos & 1 sidecar');
});

test('the window stays when the user cancels quitting', async () => {
  const stop = shell.confirmQuit(async () => ({ message: 'An export is running.', confirmLabel: 'Quit Anyway' }));
  await invoke('close');
  expect(await invoke('cancel_dialog')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 500));
  stop();
});

const report = (line: string) => invoke('report', { line });
void runAll(report).then(async (failed) => {
  // The app ends only if closing the window works, and with a failure unless the guard was asked.
  shell.confirmQuit(async () => {
    await invoke('finish', { failed });
    return null;
  });
  await invoke('close');
});
