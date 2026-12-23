import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { ExportOptions } from '../../src/imaging/index.ts';
import { RenamePlan, XmpSidecar } from '../../src/kit/index.ts';
import { AppModel } from '../../src/ui/AppModel.ts';
import { ExportDestination, exportItems, ExportSettings, photosInFolders } from '../../src/ui/culling/ExportPlan.ts';
import { refusedName } from '../../src/ui/culling/FileActions.ts';
import { placeFiles } from '../../src/ui/culling/PlaceFiles.ts';
import { renameFiles } from '../../src/ui/culling/RenameFiles.ts';
import { commonFolder } from '../../src/ui/paths.ts';
import { FakePictures } from '../imaging/fakes.ts';
import { FakeShell } from './FakeShell.ts';

const FOLDER = 'C:\\P';
const OTHER = 'C:\\Q';
const at = (name: string) => `${FOLDER}\\${name}`;
let files: MemoryFileHost;
let shell: FakeShell;
let app: AppModel;

const start = (can: Partial<MemoryFileHost['can']> = {}) => {
  files = new MemoryFileHost({ windows: true, can });
  shell = new FakeShell();
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  app = new AppModel({ files, pictures: new FakePictures(), settings: new LocalStorageSettings('', storage), shell });
};
beforeEach(() => start());
afterEach(() => app.dispose());

const touch = (folder: string, ...names: string[]) =>
  Promise.all(names.map((name) => files.writeFileAtomic(`${folder}\\${name}`, new TextEncoder().encode(name))));
const list = async (folder = FOLDER) => (await files.listFolder(folder)).map((e) => e.name).sort();
const rated = (stars: number) => new TextEncoder().encode(XmpSidecar.write(null, { stars, flag: null }));

/** Opens a folder with [names]; those without a dot are folders. */
async function open(...names: string[]) {
  await files.mkdir(FOLDER);
  await files.mkdir(OTHER);
  for (const name of names) await (name.includes('.') ? touch(FOLDER, name) : files.mkdir(at(name)));
  app.browser.sort = 'name';
  app.browser.showFolders = true;
  await app.browse(FOLDER);
}
const entry = (name: string) => app.browser.items.find((e) => files.paths.name(e.path) === name)!;
const select = (...names: string[]) => app.browser.selectAmong(names.map((name) => entry(name).id));
const selected = () => app.browser.items.filter((e) => app.browser.selection.has(e.id)).map((e) => files.paths.name(e.path));

// Placing files

test('files arrive under their names, a photo counted once', async () => {
  await open('IMG_1.CR2', 'IMG_1.jpg', 'IMG_1.xmp');
  const result = await placeFiles(files, ['IMG_1.CR2', 'IMG_1.jpg', 'IMG_1.xmp'].map(at), OTHER, 'copy');
  expect(result).toMatchObject({ files: 1, folders: 0, failed: 0 });
  expect(await list(OTHER)).toEqual(['IMG_1.CR2', 'IMG_1.jpg', 'IMG_1.xmp']);
});

test('a taken name gives the whole photo one number, and nothing is overwritten', async () => {
  await open('IMG_1.CR2', 'IMG_1.CR2.xmp', 'IMG_1 2.CR2');
  const sources = ['IMG_1.CR2', 'IMG_1.CR2.xmp'].map(at);
  await placeFiles(files, sources, FOLDER, 'copy');
  await placeFiles(files, sources, FOLDER, 'copy');
  expect(await list()).toEqual([
    'IMG_1 2.CR2', 'IMG_1 3.CR2', 'IMG_1 3.CR2.xmp', 'IMG_1 4.CR2', 'IMG_1 4.CR2.xmp', 'IMG_1.CR2', 'IMG_1.CR2.xmp',
  ]);
});

test('folders get a number and never go into themselves', async () => {
  await open('Trip');
  await touch(at('Trip'), 'x.jpg');
  expect(await placeFiles(files, [at('Trip')], FOLDER, 'copy')).toMatchObject({ folders: 1, failed: 0 });
  expect(await list(at('Trip 2'))).toEqual(['x.jpg']);
  expect(await placeFiles(files, [at('Trip')], at('Trip'), 'copy')).toMatchObject({ folders: 0, failed: 1 });
});

test('half a photo that couldn’t move goes back', async () => {
  await open('a.raf', 'a.jpg', 'b.jpg');
  const move = files.move.bind(files);
  vi.spyOn(files, 'move').mockImplementation(async (from, to) => {
    if (from === at('a.jpg')) throw new Error('in use');
    return move(from, to);
  });
  expect(await placeFiles(files, ['a.raf', 'a.jpg', 'b.jpg'].map(at), OTHER, 'move')).toMatchObject({ files: 1, failed: 1 });
  expect(await list()).toEqual(['a.jpg', 'a.raf']);
  expect(await list(OTHER)).toEqual(['b.jpg']);
});

// Clipboard, Copy to and Move to

test('copies a photo with what belongs to it, and pastes it again with one undo', async () => {
  await open('a.raf', 'a.jpg', 'b.jpg');
  app.culling.setStars(['a.raf'], 3);
  await app.browser.select('a.raf');
  await app.actions.copy();
  // The rating given just now is with it.
  expect(shell.clipboard).toEqual(['a.raf', 'a.jpg', 'a.xmp'].map(at));
  expect(app.culling.message).toBe('Copied a.raf');
  await app.actions.paste();
  expect(await list()).toEqual(['a 2.jpg', 'a 2.raf', 'a 2.xmp', 'a.jpg', 'a.raf', 'a.xmp', 'b.jpg']);
  expect(app.culling.message).toBe('Pasted 1 file');
  expect(selected()).toEqual(['a 2.raf']);
  await app.undo();
  expect(await list()).toEqual(['a.jpg', 'a.raf', 'a.xmp', 'b.jpg']);
});

test('moves to a chosen folder, remembers it, and undo brings all back', async () => {
  await open('a.jpg', 'b.jpg', 'Album');
  shell.picked = OTHER;
  select('a.jpg', 'Album');
  await app.actions.sendTo('move');
  expect(await list()).toEqual(['b.jpg']);
  expect(await list(OTHER)).toEqual(['Album', 'a.jpg']);
  expect(app.culling.message).toBe('Moved 1 photo and 1 folder to Q');
  expect(app.actions.recentDestinations).toEqual([OTHER]);
  await app.undo();
  expect(await list()).toEqual(['Album', 'a.jpg', 'b.jpg']);
  expect(await list(OTHER)).toEqual([]);
});

test('a destination that is gone is forgotten', async () => {
  await open('a.jpg');
  select('a.jpg');
  await app.actions.sendTo('copy', OTHER);
  await files.recycle([OTHER]);
  await app.actions.sendTo('copy', OTHER);
  expect(app.actions.recentDestinations).toEqual([]);
  expect(app.culling.message).toContain('isn’t there any more');
});

test('moving the viewer’s photo away shows the next one', async () => {
  await open('a.jpg', 'b.jpg');
  app.openPhoto('a.jpg');
  await app.actions.sendTo('move', OTHER);
  expect(app.viewer.current?.id).toBe('b.jpg');
  expect(app.viewer.flash.text).toBe('Moved 1 photo to Q');
});

// Dragging

test('a drag takes all of the selection when it starts in it, else only what it starts on', async () => {
  await open('a.jpg', 'b.jpg', 'c.jpg', 'Album');
  select('Album', 'a.jpg', 'c.jpg');
  expect(app.actions.pathsToDrag(entry('c.jpg'))).toEqual(['Album', 'a.jpg', 'c.jpg'].map(at));
  expect(app.actions.pathsToDrag(entry('b.jpg'))).toEqual([at('b.jpg')]);
  expect(selected()).toEqual(['b.jpg']);
  const up = app.browser.items.find((e) => e.kind === 'parent')!;
  expect(app.actions.pathsToDrag(up)).toEqual([]);
});

test('own photos move to a folder, or are copied with Ctrl or to another drive; not into the folder they are in', async () => {
  await open('a.jpg', 'Album');
  const sources = app.actions.pathsToDrag(entry('a.jpg'));
  const { actions } = app;
  expect(actions.dropEffect(sources, at('Album'), false)).toBe('move');
  expect(actions.dropEffect(sources, at('Album'), true)).toBe('copy');
  expect(actions.dropEffect(sources, 'D:\\Backup', false)).toBe('copy');
  expect(actions.dropEffect(sources, null, false)).toBeNull();
  expect(actions.dropEffect(sources, FOLDER, false)).toBeNull();
  // What comes from elsewhere is never taken away there.
  expect(actions.dropEffect([`${OTHER}\\x.jpg`], at('Album'), false)).toBe('copy');
  await actions.drop(sources, at('Album'), false);
  expect(await list()).toEqual(['Album']);
  await app.undo();
  expect(await list()).toEqual(['Album', 'a.jpg']);
  expect(actions.dropEffect(actions.pathsToDrag(entry('Album')), at('Album'), false)).toBeNull();
});

test('files dropped from elsewhere are copied into the open folder; with none open, they are opened', async () => {
  await open('a.jpg');
  await touch(OTHER, 'a.jpg', 'new.jpg');
  await app.actions.drop(['a.jpg', 'new.jpg'].map((name) => `${OTHER}\\${name}`), null, false);
  expect(await list()).toEqual(['a 2.jpg', 'a.jpg', 'new.jpg']);
  expect(await list(OTHER)).toEqual(['a.jpg', 'new.jpg']);
  expect(app.viewer.isOpen).toBe(false);
  const { browser, ...hosts } = { browser: app.browser, ...app.hosts };
  expect(browser.folder).toBe(FOLDER);
  const fresh = new AppModel(hosts);
  await fresh.actions.drop([`${OTHER}\\new.jpg`], null, false);
  expect(fresh.browser.folder).toBe(OTHER);
  fresh.dispose();
});

test('folders dropped on Favourites stay there, photos don’t', async () => {
  await open('a.jpg', 'Album');
  await app.actions.dropOnFavourites([at('a.jpg'), at('Album')]);
  expect(app.browser.favourites).toEqual([at('Album')]);
});

// Names

test('renames photos with all of their files, keeps them selected, and undoes it', async () => {
  await open('a.raf', 'a.jpg', 'a.xmp', 'b.jpg', 'c.jpg');
  select('a.raf', 'b.jpg');
  await app.actions.rename();
  const { dialog } = app;
  if (dialog?.kind !== 'rename') throw new Error('No window');
  app.show(null);
  const items = RenamePlan.make({
    photos: dialog.photos.map(({ id, group, date }) => ({ group, context: { fileName: id, date, folder: 'P' } })),
    template: 'Trip_##', start: 1, existing: dialog.existing,
  });
  await app.actions.applyRename(items);
  expect(await list()).toEqual(['Trip_01.jpg', 'Trip_01.raf', 'Trip_01.xmp', 'Trip_02.jpg', 'c.jpg']);
  expect(selected()).toEqual(['Trip_01.raf', 'Trip_02.jpg']);
  expect(app.culling.message).toBe('Renamed 2 photos');
  await app.undo();
  expect(await list()).toEqual(['a.jpg', 'a.raf', 'a.xmp', 'b.jpg', 'c.jpg']);
});

test('names can be swapped, and a rename that fails changes nothing', async () => {
  await open('a.jpg', 'b.jpg');
  await renameFiles(files, FOLDER, [{ old: 'a.jpg', new: 'b.jpg' }, { old: 'b.jpg', new: 'a.jpg' }]);
  expect(new TextDecoder().decode(await files.readFile(at('a.jpg')))).toBe('b.jpg');
  await touch(FOLDER, 'c.jpg');
  await expect(renameFiles(files, FOLDER, [{ old: 'a.jpg', new: 'z.jpg' }, { old: 'b.jpg', new: 'c.jpg' }])).rejects.toThrow();
  expect(await list()).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
});

test('makes and renames folders, both undone', async () => {
  await open('a.jpg', 'New folder');
  const answer = async (asked: Promise<void>, name?: string) => {
    await asked;
    if (app.dialog?.kind !== 'name') throw new Error('No window');
    const { question } = app.dialog;
    app.show(null);
    question.done(name ?? question.value);
    await vi.waitFor(() => expect(app.culling.message).not.toBeNull());
    return question;
  };
  expect((await answer(app.actions.newFolder())).value).toBe('New folder 2');
  await vi.waitFor(() => expect(selected()).toEqual(['New folder 2']));
  await app.undo();
  expect(await list()).toEqual(['New folder', 'a.jpg']);

  app.browser.toggleFavourite(at('New folder'));
  // Another case of its own name isn't taken.
  const { taken } = await answer(app.actions.renameFolder(at('New folder')), 'Album');
  expect(refusedName('NEW FOLDER', taken)).toBeNull();
  await vi.waitFor(async () => expect(await list()).toEqual(['Album', 'a.jpg']));
  await vi.waitFor(() => expect(app.browser.favourites).toEqual([at('Album')]));
  await app.undo();
  expect(await list()).toEqual(['New folder', 'a.jpg']);
  expect(app.browser.favourites).toEqual([at('New folder')]);
});

test('refuses names a folder can’t have', () => {
  const taken = new Set(['album']);
  for (const name of ['', ' ', 'a/b', 'a:b', 'what?', 'Album']) expect(refusedName(name, taken), name).not.toBeNull();
  for (const name of ['Lisbon', 'Lisbon 2.1', 'Київ']) expect(refusedName(name, taken), name).toBeNull();
});

// Sidecars and folders in the Recycle Bin

test('resets sidecars after asking, and undo brings the ratings back', async () => {
  await open('a.jpg', 'b.jpg');
  await files.writeFileAtomic(at('a.xmp'), rated(4));
  await app.browser.load(FOLDER);
  await vi.waitFor(() => expect(app.culling.rating('a.jpg').stars).toBe(4));
  select('a.jpg', 'b.jpg');
  const reset = app.actions.resetSidecars();
  expect(app.question?.title).toBe('Reset the sidecar of a.jpg?');
  app.question!.answer({ dontAskAgain: false });
  await reset;
  expect(await list()).toEqual(['a.jpg', 'b.jpg']);
  expect(app.culling.rating('a.jpg').stars).toBe(0);
  await app.undo();
  await vi.waitFor(() => expect(app.culling.rating('a.jpg').stars).toBe(4));
  expect(await list()).toEqual(['a.jpg', 'a.xmp', 'b.jpg']);
});

test('folders go to the Recycle Bin with the photos, asked for every time', async () => {
  await open('a.jpg', 'b.jpg', 'Album');
  await touch(at('Album'), 'x.jpg');
  app.hosts.settings.set('browser.recycleWithoutAsking', true);
  select('a.jpg', 'Album');
  const recycled = app.recycleSelected();
  await vi.waitFor(() => expect(app.question).not.toBeNull());
  expect(app.question).toMatchObject({ title: 'Move 1 photo and the folder “Album” to the Recycle Bin?', canSkip: false });
  app.question!.answer({ dontAskAgain: false });
  await recycled;
  expect(await list()).toEqual(['b.jpg']);
  await app.undo();
  expect(await list()).toEqual(['Album', 'a.jpg', 'b.jpg']);
  expect(await list(at('Album'))).toEqual(['x.jpg']);
});

test('videos open in their own program, and photos in a chosen one', async () => {
  await open('a.jpg', 'clip.mp4');
  app.openPhoto('clip.mp4');
  expect(app.viewer.isOpen).toBe(false);
  await app.actions.openWith(app.browser.visible.slice(0, 1), { id: 'paint', name: 'Paint' });
  expect(shell.opened).toEqual([{ paths: [at('clip.mp4')] }, { paths: [at('a.jpg')], app: 'paint' }]);
});

test('nothing changes files where they can’t be written', async () => {
  app.dispose();
  start({ write: true });
  await open('a.jpg');
  Object.assign(files.can, { write: false });
  select('a.jpg');
  await app.actions.rename();
  app.actions.export();
  await app.actions.newFolder();
  expect(app.dialog).toBeNull();
  expect(app.actions.dropEffect([`${OTHER}\\x.jpg`], null, false)).toBeNull();
});

// What an export is

test('finds the main photos in folders below, and counts those that are only in the cloud', async () => {
  await open('A.ARW', 'A.JPG', 'B.JPG', 'clip.mp4', 'day', '_bin');
  await touch(at('day'), 'C.DNG', 'D.DNG');
  await touch(at('_bin'), 'gone.jpg');
  files.setOnlineOnly(at('day\\D.DNG'));
  const { photos, onlineOnly } = await photosInFolders(files, [FOLDER]);
  expect(photos.map((p) => p.path).sort()).toEqual([at('A.ARW'), at('B.JPG'), at('day\\C.DNG')]);
  expect(onlineOnly).toBe(1);
});

test('a photo that is picked and also in a picked folder is exported once, as it is shown', async () => {
  await open('day', 'a.jpg');
  await touch(at('day'), 'b.jpg');
  const [a] = app.browser.visible;
  const { items } = await exportItems(files, { photos: [{ photo: a, orientation: 6 }], folders: [FOLDER] }, { kind: 'sub', name: 'Web' });
  expect(items).toEqual([
    { path: at('a.jpg'), orientation: 6, crop: undefined, destination: at('Web') }, { path: at('day\\b.jpg'), destination: at('day\\Web') },
  ]);
});

test('destinations are kept as text, and names made into ones a folder can have', () => {
  for (const text of ['same', 'sub:Export', 'path:D:\\Exports']) expect(ExportDestination.text(ExportDestination.from(text))).toBe(text);
  expect(ExportDestination.from(undefined)).toEqual({ kind: 'same' });
  expect(ExportDestination.from('sub: ')).toEqual({ kind: 'same' });
  expect(ExportDestination.folderName(' a/b. ')).toBe('a-b');
});

test('the crop and replacing originals are for one export only', () => {
  const { settings } = app.hosts;
  ExportSettings.remember(settings, { ...ExportOptions.defaults, longEdge: 2000, crop: '1:1', replaceOriginals: true }, { kind: 'sub', name: 'Web' });
  expect(ExportSettings.options(settings)).toEqual({ ...ExportOptions.defaults, longEdge: 2000 });
  expect(ExportSettings.destination(settings)).toEqual({ kind: 'sub', name: 'Web' });
});

test('the folder that holds several', () => {
  const { paths } = files;
  expect(commonFolder(['C:\\a\\b', 'C:\\a\\b\\c'], paths)).toBe('C:\\a\\b');
  expect(commonFolder(['C:\\a\\bc', 'C:\\a\\bd'], paths)).toBe('C:\\a');
  expect(commonFolder(['C:\\a', 'D:\\a'], paths)).toBeNull();
  expect(commonFolder([], paths)).toBeNull();
});

// RawBoy Desktop

test('photos go to RawBoy Desktop with their ratings already on disk', async () => {
  const sent: unknown[] = [];
  const isWritten = async () => sent.push((await list()).includes('a.xmp'));
  app.hosts.handOff = {
    isAvailable: true,
    openInEditor: async (path) => {
      await isWritten();
      sent.push(path);
    },
    sendToAuto: async (paths, as) => void sent.push([...paths, as]),
  };
  await open('a.raf', 'b.jpg', 'c.mp4', 'Trip');
  select('a.raf', 'b.jpg', 'c.mp4', 'Trip');
  app.culling.setStars(['a.raf'], 3);
  await app.actions.openInEditor();
  expect(sent).toEqual([true, at('a.raf')]);
  await app.actions.sendToAuto('film');
  // No videos: Auto develops photos.
  expect(sent.at(-1)).toEqual([at('Trip'), at('a.raf'), at('b.jpg'), 'film']);
});

test('raws and folders go to RawBoy Packer, where there is one', async () => {
  const sent: unknown[] = [];
  app.hosts.handOff = { isAvailable: true, openInEditor: async () => {}, sendToAuto: async () => {} };
  await open('a.raf', 'b.jpg', 'Trip');
  select('a.raf', 'b.jpg', 'Trip');
  expect(app.actions.canSendToPacker()).toBe(false);
  app.hosts.handOff.sendToPacker = async (paths) => void sent.push((await list()).includes('a.xmp'), ...paths);
  app.culling.setStars(['a.raf'], 3);
  await app.actions.sendToPacker();
  expect(sent).toEqual([true, at('Trip'), at('a.raf')]);
  select('b.jpg');
  expect(app.actions.canSendToPacker()).toBe(false);
});

test('without RawBoy Desktop, Windows asks for the program', async () => {
  await open('a.raf');
  select('a.raf');
  await app.actions.openInEditor();
  await app.actions.sendToAuto('looks');
  expect(shell.opened).toEqual([{ paths: [at('a.raf')], app: null }]);
});
