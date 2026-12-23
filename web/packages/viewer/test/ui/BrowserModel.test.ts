import { beforeEach, expect, test } from 'vitest';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { AppModel } from '../../src/ui/AppModel.ts';
import { BrowserModel, folderId } from '../../src/ui/browser/BrowserModel.ts';
import { XmpSidecar, type Flag } from '../../src/kit/index.ts';
import { FakePictures } from '../imaging/fakes.ts';
import { exifApp1, jpeg, type Bytes } from '../kit/files.ts';

let files: MemoryFileHost;
let stored: Map<string, string>;
let app: AppModel;
let browser: BrowserModel;

const start = () => {
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  app = new AppModel({ files, pictures: new FakePictures(), settings: new LocalStorageSettings('', storage) });
  browser = app.browser;
};
beforeEach(() => {
  files = new MemoryFileHost({ windows: true });
  stored = new Map();
  start();
});

const none = { toggle: false, shift: false };
const toggle = { toggle: true, shift: false };
const shift = { toggle: false, shift: true };
const names = () => browser.items.map((e) => e.id);
const selected = () => [...browser.selection].sort();
const sidecar = (stars: number, flag: Flag | null = null): Bytes => new TextEncoder().encode(XmpSidecar.write(null, { stars, flag }));

async function folder(path: string, contents: Record<string, Bytes | number>) {
  await files.mkdir(path);
  for (const [name, bytes] of Object.entries(contents)) {
    await files.writeFileAtomic(`${path}\\${name}`, typeof bytes === 'number' ? new Uint8Array(bytes) : bytes);
  }
}
const settled = () => expect.poll(() => browser.isReadingDates).toBe(false);

test('shows a folder, a RAW + JPEG pair once, and nothing else', async () => {
  await folder('C:\\P', { 'IMG_10.jpg': 5, 'IMG_9.CR3': 9, 'IMG_9.JPG': 3, 'notes.txt': 1, 'IMG_9.xmp': sidecar(4) });
  for (const name of ['Trip 10', 'Trip 9', '_bin']) await files.mkdir(`C:\\P\\${name}`);
  browser.sort = 'name';
  await app.browse('C:\\P');
  expect(names()).toEqual(['IMG_9.CR3', 'IMG_10.jpg']);
  expect(browser.anchor).toBe('IMG_9.CR3');
  expect(browser.selection.size).toBe(0);
  browser.showFolders = true;
  expect(names()).toEqual(['..', folderId('C:\\P\\Trip 9'), folderId('C:\\P\\Trip 10'), 'IMG_9.CR3', 'IMG_10.jpg']);
  await expect.poll(() => app.sidecars.rating('IMG_9.CR3').stars).toBe(4);
  expect(app.sidecars.has('IMG_10.jpg')).toBe(false);
});

test('orders by the date shot once the dates are read, without reading what is online only', async () => {
  const shot = (date: string) => {
    const ascii = [...new TextEncoder().encode(`${date}\0`)];
    // IFD0 with DateTime only.
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x32, 0, 2, 0, 0, 0, 20, 0, 0, 0, 26, 0, 0, 0, 0, ...ascii];
    return jpeg(10, 10, { extra: [0xff, 0xe1, 0, tiff.length + 8, ...new TextEncoder().encode('Exif'), 0, 0, ...tiff] });
  };
  await folder('C:\\P', { 'a.jpg': shot('2024:05:03 10:00:00'), 'b.jpg': shot('2024:05:01 10:00:00'), 'c.jpg': 50 });
  files.setOnlineOnly('C:\\P\\c.jpg');
  await app.browse('C:\\P');
  await settled();
  expect(names()).toEqual(['b.jpg', 'a.jpg', 'c.jpg']);
  expect(browser.anchor).toBe('b.jpg');
  expect(browser.photos.find((p) => p.id === 'a.jpg')!.date).toBe('2024:05:03 10:00:00');
  expect(files.reads).not.toContain('C:\\P\\c.jpg');
  // Known dates aren't read again.
  const reads = files.reads.length;
  await browser.reload();
  expect(browser.isReadingDates).toBe(false);
  expect(files.reads.length).toBe(reads);
});

test('clicks, ranges and keys select as in Explorer', async () => {
  await folder('C:\\P', Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`${n}.jpg`, n])));
  browser.sort = 'name';
  await app.browse('C:\\P');
  browser.click('2.jpg', none);
  browser.click('4.jpg', shift);
  expect(selected()).toEqual(['2.jpg', '3.jpg', '4.jpg']);
  browser.click('3.jpg', toggle);
  browser.click('6.jpg', toggle);
  expect(selected()).toEqual(['2.jpg', '4.jpg', '6.jpg']);
  expect(browser.targets.map((p) => p.id)).toEqual(['2.jpg', '4.jpg', '6.jpg']);
  browser.selectForContextMenu('4.jpg');
  expect(browser.selection.size).toBe(3);
  browser.selectForContextMenu('5.jpg');
  expect(selected()).toEqual(['5.jpg']);
  browser.move(-3);
  expect(selected()).toEqual(['2.jpg']);
  browser.move(-3);
  browser.move(99);
  expect(selected()).toEqual(['6.jpg']);
  browser.clearSelection();
  expect(browser.targets.map((p) => p.id)).toEqual(['6.jpg']);
  browser.showFolders = true;
  browser.selectAll();
  expect(browser.selection.size).toBe(6);
  expect(browser.selection.has('..')).toBe(false);
});

test('the marquee selects, adds with Shift and toggles with Ctrl', async () => {
  await folder('C:\\P', { '1.jpg': 1, '2.jpg': 1, '3.jpg': 1 });
  browser.sort = 'name';
  await app.browse('C:\\P');
  const base = new Set(['1.jpg', '2.jpg']);
  browser.marqueeSelect(base, ['3.jpg', '2.jpg', '..'], none);
  expect([selected(), browser.anchor]).toEqual([['2.jpg', '3.jpg'], '2.jpg']);
  browser.marqueeSelect(base, ['2.jpg', '3.jpg'], shift);
  expect(selected()).toEqual(['1.jpg', '2.jpg', '3.jpg']);
  browser.marqueeSelect(base, ['2.jpg', '3.jpg'], toggle);
  expect(selected()).toEqual(['1.jpg', '3.jpg']);
});

test('sums selected sizes, and leaves out folders and what is filtered away', async () => {
  await folder('C:\\P', { 'a.jpg': 1200, 'b.jpg': 3400, 'c.jpg': 5600 });
  await files.mkdir('C:\\P\\Album');
  browser.showFolders = true;
  browser.sort = 'name';
  await app.browse('C:\\P');
  expect(browser.selectionCounts).toEqual({ files: 0, folders: 0, bytes: null });
  browser.click(folderId('C:\\P\\Album'), none);
  expect(browser.selectionCounts).toEqual({ files: 0, folders: 1, bytes: null });
  browser.click('a.jpg', toggle);
  browser.click('c.jpg', toggle);
  expect(browser.selectionCounts).toEqual({ files: 2, folders: 1, bytes: 6800 });
  browser.filter = 'a';
  expect(browser.selectionCounts).toEqual({ files: 1, folders: 1, bytes: 1200 });
});

test('filters by flag and stars', async () => {
  await folder('C:\\P', {
    '1.jpg': 1, '1.xmp': sidecar(5, 'pick'), '2.jpg': 1, '2.xmp': sidecar(2), '3.jpg': 1, '3.xmp': sidecar(0, 'reject'), '4.jpg': 1,
  });
  browser.sort = 'name';
  await app.browse('C:\\P');
  await expect.poll(() => app.sidecars.rating('3.jpg').flag).toBe('reject');
  browser.setRatingFilter('rejects', 0);
  expect(names()).toEqual(['3.jpg']);
  browser.setRatingFilter('all', 2);
  expect(names()).toEqual(['1.jpg', '2.jpg']);
  browser.select('2.jpg');
  // Another app takes its stars away: the next photo that is left is selected.
  await files.writeFileAtomic('C:\\P\\2.xmp', sidecar(0));
  await app.sidecars.refresh(new Set(['2.xmp']));
  expect([names(), selected()]).toEqual([['1.jpg'], ['1.jpg']]);
});

test('goes up a folder and back, and remembers folders under the same names as the Mac app', async () => {
  await folder('C:\\P\\Trip', { 'a.jpg': 1 });
  browser.showFolders = true;
  await app.browse('C:\\P\\Trip');
  await browser.goUp();
  expect([browser.folder, selected()]).toEqual(['C:\\P', [folderId('C:\\P\\Trip')]]);
  expect(browser.activate(folderId('C:\\P\\Trip'))).toBe(true);
  await expect.poll(() => browser.folder).toBe('C:\\P\\Trip');
  expect(browser.activate('a.jpg')).toBe(false);
  expect(browser.recentListed).toEqual(['C:\\P\\Trip', 'C:\\P']);

  browser.togglePinnedRecent('C:\\P');
  browser.toggleFavourite('C:\\P\\Trip');
  expect(browser.isFavourite('c:\\p\\trip')).toBe(true);
  expect(JSON.parse(stored.get('browser.pinnedRecentFolders')!)).toEqual(['C:\\P']);
  start();
  expect(browser.recentListed).toEqual(['C:\\P', 'C:\\P\\Trip']);
  await app.openLastFolderIfWanted();
  expect(browser.folder).toBe('C:\\P\\Trip');
});

test('a folder that cannot be read says so, and the last one asked for wins', async () => {
  await folder('C:\\P', { 'a.jpg': 1 });
  await app.browse('C:\\Gone');
  expect(browser.loadError).toMatch(/^Can't read Gone/);
  await Promise.all([app.browse('C:\\Gone'), app.browse('C:\\P')]);
  expect([browser.folder, browser.loadError, names()]).toEqual(['C:\\P', null, ['a.jpg']]);
});

test('follows changes made by other apps, and keeps the selection', async () => {
  await folder('C:\\P', { 'a.jpg': 1, 'b.jpg': 1, 'c.jpg': 1 });
  browser.sort = 'name';
  await app.browse('C:\\P');
  browser.select('b.jpg');
  await files.writeFileAtomic('C:\\P\\aa.jpg', new Uint8Array(1));
  await expect.poll(names).toEqual(['a.jpg', 'aa.jpg', 'b.jpg', 'c.jpg']);
  expect(selected()).toEqual(['b.jpg']);
  await files.recycle(['C:\\P\\b.jpg']);
  await expect.poll(names).toEqual(['a.jpg', 'aa.jpg', 'c.jpg']);
  expect(selected()).toEqual(['c.jpg']);
  await files.writeFileAtomic('C:\\P\\c.xmp', sidecar(3));
  await expect.poll(() => app.sidecars.rating('c.jpg').stars).toBe(3);
});

test("a sidecar's turn, and RawBoy's on top of the file's own", async () => {
  const develop = (values: object) => new TextEncoder().encode(
    XmpSidecar.writeDevelop(null, JSON.stringify({ format: 'rawboy-edit', version: 1, values })));
  await folder('C:\\P', {
    'a.jpg': jpeg(10, 10, { extra: exifApp1(6) }), 'a.xmp': develop({ rotation: 1, cropLeft: 0.25 }),
    'b.jpg': jpeg(10, 10), 'b.xmp': new TextEncoder().encode(XmpSidecar.writeOrientation(null, 8)),
    'c.jpg': jpeg(10, 10, { extra: exifApp1(6) }), 'c.xmp': develop({ cropLeft: -0.5 }),
  });
  await app.browse('C:\\P');
  await expect.poll(() => app.sidecars.orientation('b.jpg')).toBe(8);
  expect(app.sidecars.orientation('a.jpg')).toBe(3);
  expect(app.sidecars.crop('a.jpg')).toEqual({ left: 0.25, top: 0, right: 1, bottom: 1 });
  expect([app.sidecars.orientation('c.jpg'), app.sidecars.crop('c.jpg')]).toEqual([undefined, undefined]);
});

test('opening a photo opens its folder with the photo selected', async () => {
  await folder('C:\\P', { 'a.jpg': 1, 'b.CR3': 1, 'b.jpg': 1 });
  await app.open('C:\\P\\b.jpg');
  expect([browser.folder, selected()]).toEqual(['C:\\P', ['b.CR3']]);
});
