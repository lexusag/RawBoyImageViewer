import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { HostError, LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { DevelopEdits, XmpSidecar, type CropRect, type Rating } from '../../src/kit/index.ts';
import { AppModel } from '../../src/ui/AppModel.ts';
import type { CullingStore } from '../../src/ui/culling/CullingStore.ts';
import { FakePictures } from '../imaging/fakes.ts';
import { exifApp1, jpeg, type Bytes } from '../kit/files.ts';

const FOLDER = 'C:\\P';
const path = (name: string) => `${FOLDER}\\${name}`;
let files: MemoryFileHost;
let app: AppModel;
let culling: CullingStore;
let loads: MockInstance<CullingStore['load']>;

const start = () => {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  app = new AppModel({ files, pictures: new FakePictures(), settings: new LocalStorageSettings('', storage) });
  follow();
};
/** Sidecars are read after the photos are on screen: [read] waits for them. */
const follow = () => {
  culling = app.culling;
  loads = vi.spyOn(culling, 'load');
};
const read = () => Promise.all(loads.mock.results.map((r) => r.value));
const browse = (folder: string) => app.browse(folder).then(read);
beforeEach(() => {
  files = new MemoryFileHost({ windows: true });
  start();
});
afterEach(() => app.dispose());

const bytes = (text: string): Bytes => new TextEncoder().encode(text);
const rated = (stars: number, flag: Rating['flag'] = null) => bytes(XmpSidecar.write(null, { stars, flag }));
const text = async (name: string) => new TextDecoder().decode(await files.readFile(path(name)));
const names = async (folder = FOLDER) => (await files.listFolder(folder)).filter((e) => e.kind === 'file').map((e) => e.name).sort();
const photo = (orientation = 1) => jpeg(30, 20, { extra: exifApp1(orientation) });

async function open(contents: Record<string, Bytes | number>) {
  await files.mkdir(FOLDER);
  for (const [name, content] of Object.entries(contents)) {
    await files.writeFileAtomic(path(name), typeof content === 'number' ? new Uint8Array(content) : content);
  }
  await browse(FOLDER);
}

// Rating

test('writes one sidecar 0.4 s after the last change, and undo goes back step by step', async () => {
  await open({ 'a.jpg': 1, 'b.jpg': 1 });
  const write = vi.spyOn(files, 'writeFileAtomic');
  culling.setStars(['a.jpg'], 2);
  culling.setStars(['a.jpg'], 4);
  culling.toggleFlag(['a.jpg'], 'pick');
  expect(culling.rating('a.jpg')).toEqual({ stars: 4, flag: 'pick' });
  expect([culling.unsaved, write.mock.calls.length]).toEqual([1, 0]);
  await vi.waitFor(async () => expect(XmpSidecar.read(await text('a.xmp'))).toEqual({ stars: 4, flag: 'pick' }));
  await vi.waitFor(() => expect([write.mock.calls.length, culling.unsaved, culling.has('a.jpg')]).toEqual([1, 0, true]));

  expect(await culling.undo()).toBe('a.jpg');
  expect(await culling.undo()).toBe('a.jpg');
  expect(culling.rating('a.jpg')).toEqual({ stars: 2, flag: null });
  await culling.undo();
  await culling.finishWrites();
  expect(XmpSidecar.read(await text('a.xmp'))).toEqual({ stars: 0, flag: null });
  expect([culling.canUndo, await culling.undo()]).toEqual([false, null]);
});

test('several photos are rated together, and undone in one step', async () => {
  await open({ 'a.jpg': 1, 'b.jpg': 1, 'c.jpg': 1, 'b.xmp': rated(3) });
  culling.setStars(['a.jpg', 'b.jpg'], 3);
  expect(['a.jpg', 'b.jpg', 'c.jpg'].map((id) => culling.rating(id).stars)).toEqual([3, 3, 0]);
  await culling.undo();
  expect(['a.jpg', 'b.jpg'].map((id) => culling.rating(id).stars)).toEqual([0, 3]);
});

test('a rating goes into every sidecar a photo has, and nothing else in them changes', async () => {
  const other = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="1" xmp:Label="Red"/></rdf:RDF></x:xmpmeta>';
  await open({ 'a.raf': 200, 'a.xmp': bytes(other), 'a.raf.xmp': rated(5) });
  expect(culling.sidecarsOf('a.raf')).toHaveLength(2);
  culling.setStars(['a.raf'], 2);
  await culling.finishWrites();
  expect(await text('a.xmp')).toBe(other.replace('Rating="1"', 'Rating="2"').replace(/$/, ''));
  expect(XmpSidecar.read(await text('a.raf.xmp')).stars).toBe(2);
});

test('a whole folder rated at once is drawn a few times, not once for each photo', async () => {
  const names = Array.from({ length: 300 }, (_, i) => `${i}.jpg`);
  await open(Object.fromEntries(names.map((name) => [name, 1])));
  let told = 0;
  culling.subscribe(() => told++);
  culling.setStars(names, 3);
  await culling.finishWrites();
  await vi.waitFor(() => expect(told).toBeGreaterThan(1));
  expect(told).toBeLessThan(10);
  expect(XmpSidecar.read(await text('299.xmp')).stars).toBe(3);
});

test('a sidecar that isn’t text is never written over, and closing the app asks', async () => {
  const broken = new Uint8Array([0xff, 0xfe, 0x3c, 0x00]);
  let asks: (() => Promise<unknown>) | undefined;
  app.dispose();
  const shell = { can: {}, confirmQuit: (ask: () => Promise<unknown>) => ((asks = ask), () => {}), onLowMemory: () => () => {}, windows: { onDisplaysChanged: () => () => {} } };
  app = new AppModel({ ...app.hosts, shell: shell as never });
  follow();
  await open({ 'a.jpg': 1, 'a.xmp': broken, 'b.jpg': 1 });
  culling.setStars(['a.jpg', 'b.jpg'], 3);
  expect(await asks!()).toMatchObject({ message: expect.stringContaining('1 photo') });
  expect(await files.readFile(path('a.xmp'))).toEqual(broken);
  expect(XmpSidecar.read(await text('b.xmp')).stars).toBe(3);
  expect([culling.unsaved, culling.message]).toEqual([1, expect.stringContaining('a.jpg')]);
  // Mended elsewhere, it is written with the next try.
  await files.writeFileAtomic(path('a.xmp'), rated(0));
  expect(await asks!()).toBeNull();
  expect(XmpSidecar.read(await text('a.xmp')).stars).toBe(3);
});

test('leaving a folder saves what waits, and coming back shows it', async () => {
  await open({ 'a.jpg': 1 });
  await files.mkdir('C:\\Q');
  culling.setStars(['a.jpg'], 5);
  await app.browse('C:\\Q');
  expect(culling.canUndo).toBe(false);
  await browse(FOLDER);
  expect(culling.rating('a.jpg').stars).toBe(5);
  expect(XmpSidecar.read(await text('a.xmp')).stars).toBe(5);
});

test('reading a folder again never brings back what was there before a change', async () => {
  await open({ 'a.jpg': 1, 'a.xmp': rated(1) });
  let go = () => {};
  const read = files.readFile.bind(files);
  vi.spyOn(files, 'readFile').mockImplementation(async (p) => {
    const content = await read(p);
    if (p.endsWith('.xmp')) await new Promise<void>((resolve) => (go = resolve));
    return content;
  });
  const rereading = culling.refresh(new Set(['a.xmp']));
  await vi.waitFor(() => expect(files.readFile).toHaveBeenCalled());
  culling.setStars(['a.jpg'], 4);
  go();
  await rereading;
  expect(culling.rating('a.jpg').stars).toBe(4);
});

// Turning

test('turning goes into the sidecar, by the photo’s own orientation, and back', async () => {
  await open({ 'a.jpg': photo(6), 'b.jpg': photo() });
  await culling.rotate(['a.jpg', 'b.jpg'], true);
  expect([culling.orientation('a.jpg'), culling.orientation('b.jpg')]).toEqual([3, 6]);
  await culling.finishWrites();
  expect([XmpSidecar.readOrientation(await text('a.xmp')), XmpSidecar.readDevelop(await text('a.xmp'))]).toEqual([3, null]);
  await culling.undo();
  expect(culling.orientation('a.jpg')).toBeUndefined();
  await culling.finishWrites();
  expect(XmpSidecar.readOrientation(await text('a.xmp'))).toBeNull();
});

const cropped = ({ left, top, right, bottom }: CropRect, more = {}) => bytes(XmpSidecar.writeDevelop(null, JSON.stringify({
  format: 'rawboy-edit', version: 1, values: { exposure: 0.5, cropLeft: left, cropTop: top, cropRight: right, cropBottom: bottom, ...more },
})));
const geometry = async (name: string) => DevelopEdits.geometry(XmpSidecar.readDevelop(await text(name))!)!;

test('rating keeps a crop that reaches past the photo, and turning turns it', async () => {
  const crop = { left: -0.1, top: 0, right: 0.8, bottom: 1.2 };
  await open({ 'a.jpg': photo(), 'a.xmp': cropped(crop) });
  // Shown: what of it is on the photo.
  expect(culling.crop('a.jpg')).toEqual({ left: 0, top: 0, right: 0.8, bottom: 1 });
  culling.setStars(['a.jpg'], 3);
  await culling.finishWrites();
  expect((await geometry('a.xmp')).crop).toEqual(crop);

  await culling.rotate(['a.jpg'], true);
  await culling.finishWrites();
  const turned = await geometry('a.xmp');
  expect(turned.rotation).toBe(1);
  for (const [side, value] of Object.entries({ left: -0.2, top: -0.1, right: 1, bottom: 0.8 })) expect(turned.crop[side as 'left']).toBeCloseTo(value);
  expect(JSON.parse(XmpSidecar.readDevelop(await text('a.xmp'))!).values.exposure).toBe(0.5);
  expect(culling.orientation('a.jpg')).toBe(6);
});

test('a photo in the cloud isn’t downloaded to read its folder, only to turn it', async () => {
  await open({ 'a.jpg': photo(6), 'a.xmp': cropped({ left: 0, top: 0, right: 0.5, bottom: 1 }, { rotation: 1 }) });
  files.setOnlineOnly(path('a.jpg'));
  start();
  files.reads.length = 0;
  await browse(FOLDER);
  expect(files.reads).not.toContain(path('a.jpg'));
  expect(culling.orientation('a.jpg')).toBe(6); // as if it lay
  await culling.rotate(['a.jpg'], true);
  expect(files.reads).toContain(path('a.jpg'));
  // Its own quarter turn, RawBoy's, and this one.
  expect(culling.orientation('a.jpg')).toBe(8);
  await culling.finishWrites();
  expect((await geometry('a.xmp')).rotation).toBe(2);
});

// The bin

test('rejects go to _bin with everything of theirs, under one free name, and come back', async () => {
  await open({ 'a.raf': 200, 'a.jpg': 1, 'a.xmp': rated(0, 'reject'), 'b.jpg': 1, 'c.jpg': 1 });
  await files.mkdir(path('_bin'));
  await files.writeFileAtomic(path('_bin\\A.JPG'), new Uint8Array(7));
  await app.browser.reload();
  await read();
  expect(culling.binCount).toBe(1);
  culling.toggleFlag(['c.jpg'], 'reject');
  await culling.moveRejectsToBin(() => app.browser.visible);
  expect(culling.message).toBe('Moved 2 rejects to _bin');
  expect(await names()).toEqual(['b.jpg']);
  // The rating given a moment ago went along.
  expect(await names(path('_bin'))).toEqual(['A.JPG', 'a-1.jpg', 'a-1.raf', 'a-1.xmp', 'c.jpg', 'c.xmp']);
  await read();
  expect([culling.binCount, app.browser.photos.map((p) => p.id)]).toEqual([3, ['b.jpg']]);

  await app.undo();
  await read();
  expect(await names()).toEqual(['a.jpg', 'a.raf', 'a.xmp', 'b.jpg', 'c.jpg', 'c.xmp']);
  expect([culling.message, culling.rating('c.jpg').flag]).toEqual(['Move to _bin undone', 'reject']);
  await culling.moveRejectsToBin(() => app.browser.visible);
  await culling.restoreBin();
  await read();
  expect(await names()).toHaveLength(7);
  expect(culling.binCount).toBe(0);
});

test('a photo that can’t move whole stays whole', async () => {
  await open({ 'a.raf': 200, 'a.jpg': 1, 'a.xmp': rated(0, 'reject'), 'b.jpg': 1, 'b.xmp': rated(0, 'reject') });
  const move = files.move.bind(files);
  vi.spyOn(files, 'move').mockImplementation(async (from, to, options) => {
    if (from === path('a.jpg')) throw new HostError('busy', 'open');
    return move(from, to, options);
  });
  await culling.moveRejectsToBin(() => app.browser.visible);
  expect(culling.message).toBe('Moved 1 to _bin; 1 couldn’t be moved: open in another program');
  expect(await names()).toEqual(['a.jpg', 'a.raf', 'a.xmp']);
});

// The Recycle Bin

const answer = async (choice: { dontAskAgain: boolean } | null) => {
  await vi.waitFor(() => expect(app.question).not.toBeNull());
  const { question } = app;
  question!.answer(choice);
  return question!;
};

test('asks before photos go to the Recycle Bin, until told not to, and undo gets them back', async () => {
  await open({ 'a.raf': 200, 'a.jpg': 1, 'a.xmp': rated(4), 'b.jpg': 1, 'c.jpg': 1 });
  let done = app.recycle(['a.raf']);
  expect((await answer(null)).title).toBe('Move 1 photo to the Recycle Bin?');
  expect([await done, app.question, (await names()).length]).toEqual([false, null, 5]);

  done = app.recycle(['a.raf']);
  await answer({ dontAskAgain: true });
  expect(await done).toBe(true);
  expect(await names()).toEqual(['b.jpg', 'c.jpg']);
  await app.recycle(['b.jpg']);
  expect([app.question, await names()]).toEqual([null, ['c.jpg']]);

  await app.undo();
  await app.undo();
  await read();
  expect(await names()).toEqual(['a.jpg', 'a.raf', 'a.xmp', 'b.jpg', 'c.jpg']);
  expect(culling.rating('a.raf').stars).toBe(4);
});

test('says once that a synced folder loses them everywhere', async () => {
  await open({ 'a.jpg': 1 });
  files.places = async () => [{ kind: 'cloud', name: 'Cloud', path: 'C:\\' }];
  for (const isNews of [true, false]) {
    const done = app.recycle(['a.jpg']);
    expect((await answer({ dontAskAgain: false })).detail.includes('syncs with the cloud')).toBe(isNews);
    await done;
    await app.undo();
  }
});

test('nothing is deleted for good where there is no Recycle Bin', async () => {
  await open({ 'a.jpg': 1 });
  files.recycle = async (paths) => ({ recycled: [], failed: paths.map((p) => ({ path: p, error: new HostError('noRecycleBin', p) })) });
  let done = app.recycle(['a.jpg']);
  await answer({ dontAskAgain: false });
  await vi.waitFor(() => expect(app.question?.action).toBe('Move to _bin'));
  expect(culling.message).toContain('no Recycle Bin here');
  await answer(null);
  await done;
  expect(await names()).toEqual(['a.jpg']);
  expect(culling.canUndo).toBe(false);

  // Known by now: the bin of the folder is what it asks about at once.
  done = app.recycle(['a.jpg']);
  expect((await answer({ dontAskAgain: false })).title).toBe('Move 1 photo to _bin instead?');
  expect(await done).toBe(true);
  expect([await names(), await names(path('_bin'))]).toEqual([[], ['a.jpg']]);
  await app.undo();
  expect(await names()).toEqual(['a.jpg']);
});

test('says which photos couldn’t go to the Recycle Bin, and why', async () => {
  await open({ 'a.jpg': 1, 'b.jpg': 1 });
  const recycle = files.recycle.bind(files);
  files.recycle = async (paths) => {
    const { recycled } = await recycle(paths.filter((p) => p !== path('b.jpg')));
    return { recycled, failed: [{ path: path('b.jpg'), error: new HostError('busy', 'b.jpg is open in another program') }] };
  };
  const done = app.recycle(['a.jpg', 'b.jpg']);
  await answer({ dontAskAgain: false });
  await vi.waitFor(() => expect(app.question?.title).toBe('1 photo couldn’t be moved'));
  expect(app.question).toMatchObject({ detail: 'b.jpg: b.jpg is open in another program', action: null });
  await answer(null);
  expect(await done).toBe(true);
  expect(await names()).toEqual(['b.jpg']);
});

// Watching

test('follows other apps’ ratings, and isn’t stirred by its own', async () => {
  await open({ 'a.jpg': 1, 'b.jpg': 1, 'b.xmp': rated(1) });
  const reload = vi.spyOn(app.browser, 'reload');
  culling.setStars(['a.jpg', 'b.jpg'], 3);
  await culling.finishWrites();
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(reload).not.toHaveBeenCalled();

  vi.useFakeTimers({ now: Date.now() + 3000, toFake: ['Date'] });
  try {
    await files.writeFileAtomic(path('b.xmp'), rated(5));
    await vi.waitFor(() => expect(culling.rating('b.jpg').stars).toBe(5));
    await files.writeFileAtomic(path('d.jpg'), new Uint8Array(1));
    await vi.waitFor(() => expect(app.browser.photos).toHaveLength(3));
  } finally {
    vi.useRealTimers();
  }
});

// Cropping

const CROP: CropRect = { left: 0.1, top: 0.2, right: 0.6, bottom: 0.7 };

test('a crop goes into RawBoy’s edits with the photo’s turn, and one undo takes both back', async () => {
  await open({ 'a.jpg': photo(6) });
  expect(await culling.orientationShown('a.jpg')).toBe(6);
  await culling.setCrop('a.jpg', CROP, 3);
  expect([culling.crop('a.jpg'), culling.orientation('a.jpg')]).toEqual([CROP, 3]);
  await culling.finishWrites();
  expect((await geometry('a.xmp')).crop).toEqual(CROP);
  expect(await culling.undo()).toBe('a.jpg');
  expect([culling.crop('a.jpg'), culling.orientation('a.jpg')]).toEqual([undefined, undefined]);
  expect(await culling.undo()).toBeNull();
});

test('the crop that was there already isn’t a change', async () => {
  await open({ 'a.jpg': photo() });
  await culling.setCrop('a.jpg', { left: 0, top: 0, right: 1, bottom: 1 }, 1);
  expect(culling.canUndo).toBe(false);
  await culling.setCrop('a.jpg', CROP);
  await culling.setCrop('a.jpg', CROP);
  await culling.undo();
  expect(culling.canUndo).toBe(false);
});

test('a photo whose orientation can’t be read isn’t cropped', async () => {
  await open({ 'a.jpg': photo() });
  files.setOnlineOnly(path('a.jpg'));
  await app.browser.reload();
  vi.spyOn(files, 'readRange').mockRejectedValue(new HostError('io', 'offline'));
  vi.spyOn(files, 'readFile').mockRejectedValue(new HostError('io', 'offline'));
  await culling.setCrop('a.jpg', CROP);
  expect([culling.crop('a.jpg'), culling.message]).toEqual([undefined, 'a.jpg couldn’t be read to crop it']);
});
