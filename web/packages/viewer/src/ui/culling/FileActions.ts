import type { App } from '../../host/ShellHost.ts';
import { HostError, type FileHost } from '../../host/index.ts';
import type { ExportOptions } from '../../imaging/index.ts';
import { AutoImport, RecentFolders, RenameItem, RenameTemplate, SelectionSummary } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { GridEntry } from '../browser/BrowserModel.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { isSameDrive } from '../paths.ts';
import { Keys } from '../settings.ts';
import { Observable } from '../Observable.ts';
import { isPicture } from '../viewer/ViewerSession.ts';
import type { FileStep } from './CullingStore.ts';
import { ExportJob } from './ExportJob.ts';
import type { ExportDestination, ExportRequest } from './ExportPlan.ts';
import { FileMoves, namesIn } from './FileMoves.ts';
import { placeFiles } from './PlaceFiles.ts';
import { renameFiles } from './RenameFiles.ts';

const { counted } = SelectionSummary;
const MOST_DESTINATIONS = 5;
/** What fits side by side and stays large enough to see. */
const MOST_IN_COLLAGE = 12;

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const isRaw = (photo: BrowsePhoto) => photo.type === 'raw';

/** "3 photos and 1 folder" */
function things(files: number, folders: number, one = 'photo'): string {
  const parts = [...(files > 0 || folders === 0 ? [counted(files, one)] : []), ...(folders > 0 ? [counted(folders, 'folder')] : [])];
  return parts.join(' and ');
}

/** What an action is for: photos of the open folder, and subfolders of it. */
export interface Targets {
  readonly photos: readonly BrowsePhoto[];
  /** Their paths. */
  readonly folders: readonly string[];
}

/** A name to type, for a folder. */
export interface NameQuestion {
  readonly title: string;
  readonly action: string;
  readonly value: string;
  /** Names that are taken, in lower case. */
  readonly taken: ReadonlySet<string>;
  readonly done: (name: string) => void;
}

/** A window over the browser or the viewer that something is chosen in. */
export type AppDialog =
  | { readonly kind: 'export'; readonly request: ExportRequest }
  | { readonly kind: 'rename'; readonly photos: readonly BrowsePhoto[]; readonly existing: readonly string[] }
  | { readonly kind: 'collage'; readonly photos: ExportRequest['photos']; readonly folder: string }
  | { readonly kind: 'name'; readonly question: NameQuestion }
  | { readonly kind: 'help' };

/** Why [name] can't be a folder's, or null when it can. */
export function refusedName(name: string, taken: ReadonlySet<string>): string | null {
  if (name.trim() === '') return 'Type a name.';
  if (RenameTemplate.sanitize(name) !== name.trim()) return 'A name can’t have / \\ : * ? " < > | in it, end with a dot, or be very long.';
  return taken.has(name.trim().toLowerCase()) ? `There is already something called “${name.trim()}” here.` : null;
}

/** What can be done with the files of the photos and folders, from the browser and the viewer: the Mac's `FileActions`. */
export class FileActions extends Observable {
  /** The export that runs, or the last one until its line is closed. */
  exporting: ExportJob | null = null;
  /** What was dragged out of the browser last: it may come back to it. */
  private dragged: ReadonlySet<string> = new Set();
  private isDragging = false;

  constructor(private readonly app: AppModel) {
    super();
  }

  private get files(): FileHost {
    return this.app.hosts.files;
  }

  // What they are for

  /** The viewer's photo; else what is selected in the browser, or the photo in its preview when nothing is. */
  get targets(): Targets {
    const { viewer, browser } = this.app;
    if (viewer.isOpen) return { photos: viewer.current ? [viewer.current] : [], folders: [] };
    const selected = browser.items.filter((entry) => browser.selection.has(entry.id));
    const folders = selected.flatMap((entry) => (entry.kind === 'folder' ? [entry.path] : []));
    return { photos: folders.length > 0 ? selected.flatMap((e) => (e.kind === 'photo' ? [e.photo] : [])) : browser.targets, folders };
  }

  /** Every file of [targets], a photo's JPEG and sidecars too, and the folders. */
  private pathsOf({ photos, folders }: Targets): string[] {
    const { culling, browser } = this.app;
    const inFolder = (name: string) => this.files.paths.join(browser.folder!, name);
    return [...folders, ...photos.flatMap(({ id, group }) => [id, ...group.companions, ...culling.sidecarsOf(id)].map(inFolder))];
  }

  /** The same once everything is written: a rating given a moment ago goes with its photo. */
  private async finishedPathsOf(targets: Targets): Promise<string[]> {
    await this.app.culling.finishWrites();
    return this.pathsOf(targets);
  }

  /** A line for whichever screen shows. */
  private say(message: string): void {
    const { viewer, culling } = this.app;
    if (viewer.isOpen) viewer.say(message);
    else culling.say(message);
  }

  /** After [action], the viewer says what the browser's bar does. */
  private async tellingViewer(action: Promise<void>): Promise<void> {
    const { viewer, culling } = this.app;
    await action;
    if (viewer.isOpen && culling.message !== null) viewer.say(culling.message);
  }

  // Clipboard

  get canCopy(): boolean {
    return this.app.hosts.shell?.can.copyFiles === true;
  }

  /** Puts the files on the clipboard: pasted elsewhere, they are copied. */
  async copy(targets = this.targets): Promise<void> {
    const { photos, folders } = targets;
    if (!this.canCopy || photos.length + folders.length === 0) return;
    const paths = await this.finishedPathsOf(targets);
    const what = photos.length === 1 && folders.length === 0 ? photos[0].id : things(photos.length, folders.length);
    await this.app.hosts.shell!.copyFilesToClipboard(paths)
      .then(() => this.say(`Copied ${what}`), (e: unknown) => this.say(`Couldn’t copy: ${reasonOf(e)}`));
  }

  /** Copies the files on the clipboard into the open folder. */
  async paste(): Promise<void> {
    const { shell } = this.app.hosts;
    if (!shell?.can.pasteFiles || !this.files.can.write || this.app.browser.folder === null) return;
    const paths = await shell.filesOnClipboard().catch(() => []);
    if (paths.length === 0) return this.say('No files to paste');
    await this.place(paths, this.app.browser.folder, 'copy', { verb: 'Pasted', one: 'file' });
  }

  // Into another folder

  /** Copies or moves [sources] into [folder], tells how it went, and keeps it undoable. */
  private place(
    sources: readonly string[], folder: string, how: 'copy' | 'move', { verb, one }: { verb: string; one: string },
  ): Promise<void> {
    const { culling, browser } = this.app;
    const { files } = this;
    const { paths } = files;
    const isHere = browser.folder !== null && paths.same(folder, browser.folder);
    const where = isHere ? '' : ` to ${paths.name(folder)}`;
    let arrived: string[] = [];
    if (sources.length > MOST_DESTINATIONS) this.say(`${how === 'copy' ? 'Copying' : 'Moving'} ${sources.length} files…`);
    return culling.changeFiles(async (open, note) => {
      if (how === 'move') note(sources.map((path) => paths.name(path)));
      const { placed, files: count, folders, failed } = await placeFiles(files, sources, folder, how);
      const moves = placed.flatMap((photo) => photo.moves);
      if (how === 'move') note(moves.map(({ from }) => paths.name(from)));
      arrived = moves.flatMap((move) => ('to' in move ? [move.to] : []));
      const refused = `${counted(failed, 'item')} couldn’t be ${how === 'copy' ? 'copied' : 'moved'}`;
      const message = count + folders === 0 ? refused : `${verb} ${things(count, folders, one)}${where}${failed > 0 ? `; ${refused}` : ''}`;
      if (moves.length === 0) return { message };
      const undo: FileStep['undo'] = how === 'move'
        ? async (noteBack) => {
          noteBack(moves.map(({ from }) => paths.name(from)));
          const away = await FileMoves.moveBack(files, open, placed);
          return away === 0 ? `Move${where} undone` : `${counted(away, 'file')} couldn’t be moved back`;
        }
        : () => this.recycleCopies(arrived);
      return { message, undo };
    }).then(() => {
      if (isHere && !this.app.viewer.isOpen) this.selectPaths(arrived);
    });
  }

  /** What was copied here goes to the Recycle Bin, never away for good. */
  private async recycleCopies(copies: readonly string[]): Promise<string> {
    const { failed } = await this.files.recycle([...copies]);
    if (failed.length === 0) return `${copies.length === 1 ? 'The copy is' : 'The copies are'} in the Recycle Bin`;
    const hasNoBin = failed.some(({ error }) => error instanceof HostError && error.code === 'noRecycleBin');
    return hasNoBin ? 'The copies stay: there is no Recycle Bin here' : `${counted(failed.length, 'file')} couldn’t be moved to the Recycle Bin`;
  }

  /** Selects the photos and folders at [paths], those that are shown. */
  private selectPaths(paths: readonly string[]): void {
    const { browser } = this.app;
    const wanted = new Set(paths.map((path) => path.toLowerCase()));
    browser.selectAmong(browser.items.filter((entry) => wanted.has(entry.path.toLowerCase())).map((entry) => entry.id));
  }

  /** The folders Copy to and Move to went to lately, the last one first. */
  get recentDestinations(): string[] {
    return this.app.hosts.settings.strings(Keys.recentDestinations) ?? [];
  }

  get canPlace(): boolean {
    return this.files.can.write && this.app.browser.folder !== null;
  }

  /** Copies or moves [targets] into [folder], or into one that is asked for. */
  async sendTo(how: 'copy' | 'move', folder?: string, targets = this.targets): Promise<void> {
    const { shell, settings } = this.app.hosts;
    const { paths } = this.files;
    const open = this.app.browser.folder;
    const to = folder ?? (await shell?.pickSaveFolder().catch(() => null));
    if (!to || open === null || this.app.browser.folder !== open) return;
    if (paths.same(to, open)) return this.say('That is this folder');
    if ((await this.files.stat(to).catch(() => null))?.kind !== 'folder') {
      settings.set(Keys.recentDestinations, this.recentDestinations.filter((recent) => !paths.same(recent, to)));
      return this.say(`${paths.name(to)} isn’t there any more`);
    }
    const remembered = RecentFolders.remembering(to, this.recentDestinations, paths.same).slice(0, MOST_DESTINATIONS);
    settings.set(Keys.recentDestinations, remembered);
    await this.tellingViewer(this.place(await this.finishedPathsOf(targets), to, how, { verb: how === 'copy' ? 'Copied' : 'Moved', one: 'photo' }));
  }

  // Dragging

  /** Starts dragging [entry] out of the browser, with all of the selection when it is in it. */
  drag(entry: GridEntry): void {
    const { shell } = this.app.hosts;
    if (!shell?.can.dragFiles || this.isDragging || entry.kind === 'parent') return;
    this.isDragging = true;
    void this.app.culling.finishWrites().then(() => shell.dragFiles(this.pathsToDrag(entry))).catch(() => {}).finally(() => (this.isDragging = false));
  }

  /** What a drag of [entry] takes along; nothing for "Up a folder". */
  pathsToDrag(entry: GridEntry): string[] {
    if (entry.kind === 'parent') return [];
    this.app.browser.selectForContextMenu(entry.id);
    const paths = this.pathsOf(this.targets);
    this.dragged = new Set(paths);
    return paths;
  }

  private isOwnDrag(sources: readonly string[]): boolean {
    return sources.length > 0 && sources.every((path) => this.dragged.has(path));
  }

  /** Whether [sources] dropped on [target] (a folder, or null: the open one) are moved there, copied, or not taken. */
  dropEffect(sources: readonly string[], target: string | null, copies: boolean): 'copy' | 'move' | null {
    const { paths } = this.files;
    const { folder } = this.app.browser;
    const isOwn = this.isOwnDrag(sources);
    if (!this.files.can.write || this.app.isAsking) return null;
    if (target === null || (folder !== null && paths.same(target, folder))) return isOwn ? null : 'copy';
    if (isOwn && sources.some((path) => paths.same(path, target))) return null;
    // From elsewhere, files are never taken away.
    return isOwn && !copies && folder !== null && isSameDrive(folder, target, paths) ? 'move' : 'copy';
  }

  /** Files were dropped: on a folder's tile or row, or with null anywhere else in the browser. */
  async drop(sources: readonly string[], target: string | null, copies: boolean): Promise<void> {
    const { app } = this;
    const { folder } = app.browser;
    if (sources.length === 0) return;
    const isOwn = this.isOwnDrag(sources);
    // Nothing is open, or something is over the browser: what comes is to be looked at.
    if (target === null && !isOwn && !app.isAsking && (folder === null || app.viewer.isOpen || app.compare.isOpen)) return app.open(sources[0]);
    const how = this.dropEffect(sources, target, copies);
    if (how === null || folder === null) return;
    const words = { verb: how === 'copy' ? 'Copied' : 'Moved', one: isOwn ? 'photo' : 'file' };
    await this.place(sources, target ?? folder, how, words);
  }

  /** Folders dropped on Favourites are kept there. */
  async dropOnFavourites(sources: readonly string[]): Promise<void> {
    const { browser } = this.app;
    for (const path of sources) {
      const isFolder = (await this.files.stat(path).catch(() => null))?.kind === 'folder';
      if (isFolder && !browser.isFavourite(path)) browser.toggleFavourite(path);
    }
  }

  // Names

  /** Asks how to rename [photos], or the selected ones. */
  async rename(photos = this.targets.photos): Promise<void> {
    const { app } = this;
    if (app.viewer.isOpen) return this.say('Rename photos from the browser (F2)');
    const { folder } = app.browser;
    const { folders } = this.targets;
    if (folder === null || !this.files.can.write || app.isAsking) return;
    if (photos.length === 0) return folders.length === 1 ? this.renameFolder(folders[0]) : undefined;
    const existing = (await this.files.listFolder(folder).catch(() => [])).map((entry) => entry.name);
    // The sidecars as they are now: some were written since the folder was read.
    const withSidecars = photos.map((photo) => ({ ...photo, group: { ...photo.group, sidecars: [...app.culling.sidecarsOf(photo.id)] } }));
    if (app.browser.folder === folder) app.show({ kind: 'rename', photos: withSidecars, existing });
  }

  /** Renames as [items] say, all or none; the renamed photos stay selected. */
  async applyRename(items: readonly RenameItem[]): Promise<void> {
    const { culling, browser } = this.app;
    const changing = items.filter((item) => item.status.kind === 'ok');
    const names = changing.flatMap((item) => item.files);
    let isDone = false;
    await culling.changeFiles(async (folder, note) => {
      const both = names.flatMap((n) => [n.old, n.new]);
      note(both);
      try {
        await renameFiles(this.files, folder, names);
      } catch (e) {
        return { message: `Couldn’t rename: ${reasonOf(e).replace(/\.$/, '')}. Nothing was changed.` };
      }
      note(both);
      isDone = true;
      return {
        message: `Renamed ${counted(changing.length, 'photo')}`,
        undo: async (noteBack) => {
          noteBack(both);
          await renameFiles(this.files, folder, names.map((n) => ({ old: n.new, new: n.old })));
          noteBack(both);
          return 'Rename undone';
        },
      };
    });
    if (isDone) browser.selectAmong(items.map(RenameItem.newMain));
  }

  // Folders

  private async askName(folder: string, question: Omit<NameQuestion, 'taken'>, own?: string): Promise<void> {
    const taken = await namesIn(this.files, folder).catch(() => null);
    if (taken === null || this.app.isAsking) return;
    let { value } = question;
    if (own !== undefined) taken.delete(own.toLowerCase());
    for (let k = 2; taken.has(value.toLowerCase()); k++) value = `${question.value} ${k}`;
    this.app.show({ kind: 'name', question: { ...question, value, taken } });
  }

  /** Asks for a name and makes a folder of it in [parent], the open folder unless said otherwise. */
  async newFolder(parent = this.app.browser.folder): Promise<void> {
    if (parent === null || !this.files.can.write) return;
    await this.askName(parent, { title: 'New folder', action: 'Create', value: 'New folder', done: (name) => void this.createFolder(parent, name) });
  }

  private async createFolder(parent: string, name: string): Promise<void> {
    const { culling } = this.app;
    const { files } = this;
    const path = files.paths.join(parent, name);
    await culling.changeFiles(async () => {
      await files.mkdir(path);
      return {
        message: `Created “${name}”`,
        undo: async () => {
          if ((await files.listFolder(path)).length > 0) return `“${name}” isn’t empty, so it stays`;
          const { failed } = await files.recycle([path]);
          return failed.length > 0 ? `“${name}” couldn’t be removed` : 'New folder undone';
        },
      };
    });
    this.selectPaths([path]);
  }

  async renameFolder(path: string): Promise<void> {
    const { files } = this;
    const { paths } = files;
    const parent = paths.parent(path);
    if (parent === null || !files.can.moveFolders) return;
    const old = paths.name(path);
    const rename = async (name: string) => {
      if (name === old) return;
      const to = paths.join(parent, name);
      const move = async (from: string, into: string) => {
        await files.move(from, into);
        this.app.browser.folderMoved(from, into);
      };
      await this.app.culling.changeFiles(async () => {
        await move(path, to);
        return {
          message: `Renamed to “${name}”`,
          undo: async () => {
            await move(to, path);
            return 'Rename undone';
          },
        };
      });
      this.selectPaths([to]);
    };
    await this.askName(parent, { title: `Rename “${old}”`, action: 'Rename', value: old, done: (name) => void rename(name) }, old);
  }

  // Sidecars

  /** The photos among [photos] that have sidecars. */
  withSidecars(photos = this.targets.photos): readonly BrowsePhoto[] {
    return photos.filter((photo) => this.app.culling.has(photo.id));
  }

  async resetSidecars(photos = this.targets.photos): Promise<void> {
    const { app } = this;
    const { folder } = app.browser;
    const some = this.withSidecars(photos);
    if (some.length === 0 || app.isAsking) return;
    const [them, their] = some.length === 1 ? ['It goes', 'its'] : ['They go', 'their'];
    const answer = await app.ask({
      title: some.length === 1 ? `Reset the sidecar of ${some[0].id}?` : `Reset the sidecars of ${counted(some.length, 'photo')}?`,
      detail: `${them} to the Recycle Bin with ${their} stars, flags, turns, crops and RawBoy edits. The photos stay as they are, and Ctrl+Z puts `
        + 'everything back.',
      action: 'Reset', canSkip: false,
    });
    if (answer && app.browser.folder === folder) await this.tellingViewer(app.culling.resetSidecars(some.map((photo) => photo.id)));
  }

  // Exports and collages

  /** Photos as they are shown now, with their turns and crops. */
  private asShown(photos: readonly BrowsePhoto[]): ExportRequest['photos'] {
    const { culling } = this.app;
    return photos.filter(isPicture).map((photo) => ({ photo, orientation: culling.orientation(photo.id), crop: culling.crop(photo.id) }));
  }

  get canExport(): boolean {
    return this.files.can.write;
  }

  /** Asks how to export [targets]. */
  export({ photos, folders }: Targets = this.targets): void {
    this.askExport({ photos: this.asShown(photos), folders });
  }

  askExport(request: ExportRequest): void {
    if (!this.canExport || this.app.isAsking) return;
    if (this.exporting?.isRunning) return this.say('An export is still running');
    if (request.photos.length + request.folders.length === 0) return this.say('No photos to export');
    this.app.show({ kind: 'export', request });
  }

  /** Exports in the background; the bar under the photos shows how far it is. */
  async startExport(request: ExportRequest, options: ExportOptions, to: ExportDestination): Promise<void> {
    if (this.exporting?.isRunning) return this.say('An export is still running');
    const job = new ExportJob(this.app.hosts);
    this.exporting = job;
    this.changed();
    if (this.app.viewer.isOpen) this.app.viewer.say('Exporting…');
    await job.run(request, options, to);
    if (this.app.viewer.isOpen) this.app.viewer.say(job.text);
  }

  closeExport(): void {
    if (this.exporting?.isRunning) return;
    this.exporting = null;
    this.changed();
  }

  /** Up to twelve pictures on one canvas. */
  collage(photos = this.targets.photos): void {
    const { folder } = this.app.browser;
    if (folder === null || !this.canExport || this.app.isAsking) return;
    const pictures = photos.filter(isPicture).slice(0, MOST_IN_COLLAGE);
    if (pictures.length < 2) return this.say('Select two or more photos to make a collage');
    this.app.show({ kind: 'collage', photos: this.asShown(pictures), folder });
  }

  /** Tells of the collage at [path], and shows it in File Explorer. */
  collageSaved(path: string): void {
    this.say(`Saved collage ${this.files.paths.name(path)}`);
    if (this.files.can.reveal) void this.files.reveal(path).catch(() => {});
  }

  // Other programs

  get canSendToRawBoy(): boolean {
    return this.app.hosts.handOff?.isAvailable === true;
  }

  /** Opens the first of [photos] in RawBoy Desktop, which edits one at a time; without it, with a program Windows asks for. */
  async openInEditor(photos = this.targets.photos): Promise<void> {
    const { handOff, shell } = this.app.hosts;
    const [photo] = photos;
    if (!photo) return;
    if (!handOff || !this.canSendToRawBoy) return shell?.can.openFiles ? this.openWith([photo], null) : undefined;
    // The editor reads the sidecars.
    await this.app.culling.finishWrites();
    await handOff.openInEditor(photo.path).then(
      () => this.say(photos.length > 1 ? `Opening ${photo.id} only: RawBoy Pro takes one photo at a time` : `Opening ${photo.id} in RawBoy Pro`),
      (e: unknown) => this.say(`Couldn’t open it in RawBoy Pro: ${reasonOf(e)}`),
    );
  }

  /** Adds [targets] to RawBoy Auto's batch. */
  async sendToAuto(how: AutoImport, { photos, folders }: Targets = this.targets): Promise<void> {
    const { handOff } = this.app.hosts;
    const pictures = photos.filter(isPicture);
    if (!handOff || !this.canSendToRawBoy || pictures.length + folders.length === 0) return;
    await this.app.culling.finishWrites();
    await handOff.sendToAuto([...folders, ...pictures.map((photo) => photo.path)], how).then(
      () => this.say(`Sent ${things(pictures.length, folders.length)} to RawBoy Auto as ${AutoImport.label(how)}`),
      (e: unknown) => this.say(`Couldn’t send to RawBoy Auto: ${reasonOf(e)}`),
    );
  }

  /** Whether RawBoy Packer takes something of [targets]. */
  canSendToPacker({ photos, folders }: Targets = this.targets): boolean {
    return this.canSendToRawBoy && this.app.hosts.handOff?.sendToPacker != null && (folders.length > 0 || photos.some(isRaw));
  }

  /** Adds the raws of [targets] to RawBoy Packer's list. */
  async sendToPacker(targets: Targets = this.targets): Promise<void> {
    if (!this.canSendToPacker(targets)) return;
    const raws = targets.photos.filter(isRaw);
    // The Packer copies the sidecars.
    await this.app.culling.finishWrites();
    await this.app.hosts.handOff!.sendToPacker!([...targets.folders, ...raws.map((photo) => photo.path)]).then(
      () => this.say(`Sent ${things(raws.length, targets.folders.length, 'raw')} to RawBoy Packer`),
      (e: unknown) => this.say(`Couldn’t send to RawBoy Packer: ${reasonOf(e)}`),
    );
  }

  /** Opens the files as a double click in File Explorer does. */
  async openOutside(paths: readonly string[]): Promise<void> {
    const { shell } = this.app.hosts;
    if (!shell?.can.openFiles) return;
    await shell.openFiles([...paths]).catch((e: unknown) => this.say(`Couldn’t open ${this.files.paths.name(paths[0])}: ${reasonOf(e)}`));
  }

  /** The programs that say they open [photo]'s kind of file. */
  async appsFor(photo: BrowsePhoto): Promise<App[]> {
    return (await this.app.hosts.shell?.appsFor(photo.path).catch(() => [])) ?? [];
  }

  /** Opens the photos' main files with [program], or with one that Windows asks for. */
  async openWith(photos: readonly BrowsePhoto[], program: App | null): Promise<void> {
    await this.app.culling.finishWrites();
    await this.app.hosts.shell?.openFilesWith(photos.map((photo) => photo.path), program?.id ?? null)
      .catch((e: unknown) => this.say(`Couldn’t open ${program?.name ?? photos[0].id}: ${reasonOf(e)}`));
  }
}
