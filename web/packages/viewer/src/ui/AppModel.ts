import { HostError, type CrashReports, type FileChange, type FileHost, type QuitQuestion, type SettingsStore, type ShellHost, type Unsubscribe } from '../host/index.ts';
import { ImageStore, ThumbnailStore, type PictureHost, type RawDeveloper } from '../imaging/index.ts';
import { PhotoFileType, SelectionSummary } from '../kit/index.ts';
import { BrowserModel } from './browser/BrowserModel.ts';
import { BIN_FOLDER } from './browser/FolderScanner.ts';
import { CompareSession } from './compare/CompareSession.ts';
import { CullingStore } from './culling/CullingStore.ts';
import { FileActions, type AppDialog } from './culling/FileActions.ts';
import type { RefusedPhoto } from './culling/FileMoves.ts';
import type { HelpSection } from './help/HelpContent.ts';
import { Observable } from './Observable.ts';
import type { PhotoHandOff } from './PhotoHandOff.ts';
import { cacheLimitMB, Keys, setting } from './settings.ts';
import { isPicture, ViewerSession } from './viewer/ViewerSession.ts';
import { defaultOptions, type ViewerOptions } from './ViewerOptions.ts';

/** What the screens need from the app they are in. */
export interface ViewerHosts {
  files: FileHost;
  pictures: PictureHost;
  settings: SettingsStore;
  /** Where there is one: a folder picker and the clipboard for files. */
  shell?: ShellHost;
  /** Develops raws, for those without a large enough JPEG inside. */
  raws?: RawDeveloper;
  /** RawBoy Desktop, to edit photos in. */
  handOff?: PhotoHandOff;
  /** Remembers what is being done, for when it goes wrong. */
  crashes?: CrashReports;
  /** The app's name and version, for Help. */
  version?: string;
  /** The app's own keys, which come first in Help. */
  help?: readonly HelpSection[];
}

/** Asked before photos go to the Recycle Bin, and told when they couldn't. */
export interface RecycleQuestion {
  readonly title: string;
  readonly detail: string;
  /** What the button says that does it; without one there is nothing to decide, only to read. */
  readonly action: string | null;
  /** Whether it can be left out from now on. */
  readonly canSkip: boolean;
  /** Null: leave them. */
  answer(choice: { dontAskAgain: boolean } | null): void;
}

/** Everything the browser and the viewer share. The app that shows them makes it and keeps it. */
export class AppModel extends Observable {
  readonly culling: CullingStore;
  readonly browser: BrowserModel;
  readonly thumbnails: ThumbnailStore;
  readonly images: ImageStore;
  readonly viewer: ViewerSession;
  readonly compare: CompareSession;
  readonly actions: FileActions;
  options: ViewerOptions;
  /** The viewer or Compare is over the whole display, rather than in the window. */
  fillsScreen = false;
  /** What the screen has to ask now. */
  question: RecycleQuestion | null = null;
  /** What is being chosen in a window over the rest. */
  dialog: AppDialog | null = null;
  /** How the viewer was opened this time, when that isn't as [options] say. */
  private staysInWindow: boolean | null = null;
  /** The folders found to have no Recycle Bin. */
  private readonly binless = new Set<string>();
  private unwatch: Unsubscribe | null = null;
  private watched: string | null = null;
  private readonly stops: Unsubscribe[];

  constructor(readonly hosts: ViewerHosts, options: Partial<ViewerOptions> = {}) {
    super();
    const { files, settings, pictures } = hosts;
    this.options = { ...defaultOptions, ...options };
    this.culling = new CullingStore(files);
    this.browser = new BrowserModel(files, settings, this.culling);
    this.thumbnails = new ThumbnailStore(hosts);
    this.images = new ImageStore(hosts);
    this.viewer = new ViewerSession(this);
    this.compare = new CompareSession(this);
    this.actions = new FileActions(this);
    this.culling.onFacts = () => {
      this.browser.ratingsChanged();
      this.viewer.sidecarsChanged();
      this.compare.sidecarsChanged();
    };
    this.culling.onFilesMoved = async () => {
      await this.browser.reload();
      this.browser.refreshTree();
    };
    this.browser.onPhotos = () => this.photosChanged();
    this.viewer.onClose = this.compare.onClose = (id) => {
      if (this.browser.visible.some((photo) => photo.id === id)) this.browser.select(id!);
    };
    this.browser.onLoad = (folder) => void this.watch(folder);
    const applyLimit = () => void pictures.limitThumbnailCache(cacheLimitMB(settings) * 1_000_000).catch(() => {});
    applyLimit();
    this.stops = [
      settings.onChange((key) => key === Keys.cacheLimitMB && applyLimit()),
      hosts.shell?.windows.onDisplaysChanged(() => this.fillsScreen && this.fitToDisplay()) ?? (() => {}),
      hosts.shell?.confirmQuit(() => this.saveBeforeQuit()) ?? (() => {}),
      hosts.shell?.onLowMemory(() => this.images.saveMemory()) ?? (() => {}),
    ];
  }

  /** The app is done with it: frees the pictures and stops watching. */
  dispose(): void {
    for (const stop of this.stops) stop();
    this.culling.flushWrites();
    this.question?.answer(null);
    this.viewer.dispose();
    this.compare.close();
    this.unwatch?.();
    this.unwatch = null;
    this.watched = null;
    this.thumbnails.clear();
    this.images.clear();
  }

  /** Something is asked or chosen: everything else rests. */
  get isAsking(): boolean {
    return this.question !== null || this.dialog !== null;
  }

  /** Shows [dialog]; null closes the one that shows. */
  show(dialog: AppDialog | null): void {
    this.dialog = dialog;
    this.changed();
  }

  /** Every key and gesture, in a window. */
  showHelp(): void {
    if (!this.isAsking) this.show({ kind: 'help' });
  }

  /** Opens what the system or a drop handed over: a folder in the browser, or a photo with its folder behind it. */
  async open(path: string): Promise<void> {
    const { files } = this.hosts;
    if ((await files.stat(path)).kind === 'folder') return this.browse(path);
    const folder = files.paths.parent(path);
    if (folder === null) return;
    await this.browser.load(folder, { select: files.paths.name(path) });
    const { current } = this.browser;
    if (current && this.browser.selection.has(current.id)) this.openPhoto(current.id);
    else this.closeViews();
  }

  /** Shows [folder] in the browser, closing the viewer. */
  browse(folder: string): Promise<void> {
    this.closeViews();
    return this.browser.load(folder);
  }

  /**
   * What a double click or Enter does with a photo: the viewer, on the browser's photos in its order. [inHostWindow] is for
   * this time only, in place of the option.
   */
  openPhoto(id: string, inHostWindow?: boolean): void {
    if (!this.viewer.isOpen) this.staysInWindow = inHostWindow ?? null;
    this.browser.select(id);
    // The viewer shows pictures only: a video opens in the program it belongs to.
    const { current } = this.browser;
    if (current?.type === 'video') void this.actions.openOutside([current.path]);
    else this.viewer.open(this.browser.visible, id);
  }

  /** A slideshow of the browser's photos, from [id] on. */
  openSlideshow(id: string): void {
    this.openPhoto(id);
    if (this.viewer.isOpen && !this.viewer.slideshow.isRunning) this.viewer.toggleSlideshow();
  }

  /** The viewer on the photo that is current in the browser, the other way than the option says: over the display, or in the window. */
  openTheOtherWay(): void {
    const { current } = this.browser;
    if (current && !this.viewer.isOpen && !this.compare.isOpen) this.openPhoto(current.id, !this.options.viewerInHostWindow);
  }

  /** Back to the browser, and into the window. */
  closeViews(): void {
    this.viewer.close();
    this.compare.close();
  }

  /** Up to four photos side by side; one alone with the next. */
  openCompare(ids: readonly string[]): void {
    const { visible, folder } = this.browser;
    const pictures = visible.filter(isPicture);
    const at = pictures.findIndex((p) => p.id === ids[0]);
    const chosen = ids.length === 1 && at >= 0 ? pictures.slice(at, at + 2) : pictures.filter((p) => ids.includes(p.id));
    if (folder === null || chosen.length < 2) return;
    if (!this.viewer.isOpen) this.staysInWindow = null;
    this.viewer.close(true);
    this.compare.open(chosen.slice(0, 4), pictures);
  }

  /** There is a display to fill, and the host leaves it to the viewer. */
  get canFillScreen(): boolean {
    return this.hosts.shell !== undefined && !(this.staysInWindow ?? this.options.viewerInHostWindow);
  }

  /** What opens over the browser fills the display, where it may, or goes back into the window. */
  setFillsScreen(on: boolean): void {
    if (on) this.fitToDisplay();
    const { shell } = this.hosts;
    if (!shell || on === this.fillsScreen || (on && !this.canFillScreen)) return;
    this.fillsScreen = on;
    this.changed();
    // Refused: it still has the whole window.
    void (on ? shell.windows.enterFullScreen() : shell.windows.leaveFullScreen()).catch(() => {});
  }

  /** Previews are as large as the display, so that a photo is sharp at fit whichever way it is turned. */
  private fitToDisplay(): void {
    // Tests of the logic have no display.
    if (typeof screen === 'undefined') return;
    this.images.setPreviewPixels(Math.round(Math.max(screen.width, screen.height) * devicePixelRatio));
  }

  /** A folder's tile opens the folder, a photo's the photo. */
  activate(id: string): void {
    if (!this.browser.activate(id)) this.openPhoto(id);
  }

  async chooseFolder(): Promise<void> {
    const folder = await this.hosts.shell?.pickFolder();
    if (folder) await this.browse(folder);
  }

  /** Back in the folder the last session left, when Settings say so and nothing else was opened. */
  async openLastFolderIfWanted(): Promise<void> {
    if (!setting(this.hosts.settings, Keys.openLastFolder, true)) return;
    const last = await this.browser.lastFolder();
    if (last !== null && this.browser.folder === null && this.browser.opening === null) await this.browse(last);
  }

  /** Undoes the last rating, turn or move, and shows the photo it was about. True when there was something. */
  async undo(): Promise<boolean> {
    if (!this.culling.canUndo) return false;
    const id = await this.culling.undo();
    if (id !== null && this.viewer.isOpen) this.viewer.goTo(id);
    else if (id !== null && this.browser.visible.some((p) => p.id === id)) this.browser.select(id);
    return true;
  }

  get canReveal(): boolean {
    return this.hosts.files.can.reveal;
  }

  get canRecycle(): boolean {
    return this.hosts.files.can.recycle;
  }

  /**
   * Asks, unless told not to, then moves the photos with their JPEGs and sidecars to the Recycle Bin, and the subfolders at
   * [folders], for which it always asks. False when nothing was tried.
   */
  async recycle(ids: readonly string[], folders: readonly string[] = []): Promise<boolean> {
    const { settings } = this.hosts;
    const { folder } = this.browser;
    if (ids.length + folders.length === 0 || folder === null || !this.canRecycle || this.isAsking) return false;
    if (this.binless.has(folder) && folders.length === 0) return this.moveToBin(folder, ids, !settings.bool(Keys.recycleWithoutAsking));
    if (folders.length > 0 || !settings.bool(Keys.recycleWithoutAsking)) {
      const isNews = !settings.bool(Keys.syncedBinExplained) && (await this.isSynced(folder));
      const choice = await this.askToRecycle(ids.length, folders.map(this.hosts.files.paths.name), isNews);
      if (!choice) return false;
      if (choice.dontAskAgain) settings.set(Keys.recycleWithoutAsking, true);
      if (isNews) settings.set(Keys.syncedBinExplained, true);
    }
    // Another folder was opened from outside meanwhile: the names mean other photos there.
    if (this.browser.folder !== folder) return false;
    const one = folders.length > 0 ? 'item' : 'photo';
    const refused = await this.culling.discard(ids, 'recycleBin', folders.map(this.hosts.files.paths.name));
    const withoutBin = refused
      .filter(({ main, error }) => ids.includes(main) && error instanceof HostError && error.code === 'noRecycleBin');
    if (withoutBin.length === 0) return this.tell(refused, one);
    this.binless.add(folder);
    await this.moveToBin(folder, withoutBin.map(({ main }) => main), true);
    return this.tell(refused.filter((photo) => !withoutBin.includes(photo)), one);
  }

  /** Where Windows would delete for good, the folder's own `_bin` takes them instead. */
  private async moveToBin(folder: string, ids: readonly string[], asks: boolean): Promise<boolean> {
    const [them, stay] = ids.length === 1 ? ['it', 'it stays'] : ['them', 'they stay'];
    if (asks && !(await this.ask({
      title: `Move ${SelectionSummary.counted(ids.length, 'photo')} to ${BIN_FOLDER} instead?`,
      detail: `This folder’s drive has no Recycle Bin, so Windows would delete ${them} for good. In the folder’s ${BIN_FOLDER}, ${stay} `
        + `on the drive, and Ctrl+Z puts ${them} back.`,
      action: `Move to ${BIN_FOLDER}`,
      canSkip: false,
    }))) return false;
    if (this.browser.folder !== folder) return false;
    return this.tell(await this.culling.discard(ids, 'bin'));
  }

  /** Says which photos are still there, and why: a line in the bar is easily missed. Always true, as what was asked is done. */
  private async tell(refused: readonly RefusedPhoto[], one = 'photo'): Promise<boolean> {
    if (refused.length === 0) return true;
    const [{ main, error }] = refused;
    const others = refused.length - 1;
    await this.ask({
      title: `${SelectionSummary.counted(refused.length, one)} couldn’t be moved`,
      detail: `${main}: ${error instanceof Error ? error.message : String(error)}${others > 0 ? ` (and ${others} more)` : ''}`,
      action: null,
      canSkip: false,
    });
    return true;
  }

  /** The same for what is selected in the browser; not for the photo that is only in the preview. */
  recycleSelected(): Promise<boolean> {
    const { visible, items, selection } = this.browser;
    return this.recycle(
      visible.filter((p) => selection.has(p.id)).map((p) => p.id),
      items.flatMap((entry) => (entry.kind === 'folder' && selection.has(entry.id) ? [entry.path] : [])),
    );
  }

  private askToRecycle(photos: number, folders: readonly string[], isSynced: boolean): Promise<{ dontAskAgain: boolean } | null> {
    const what = [
      ...(photos > 0 ? [SelectionSummary.counted(photos, 'photo')] : []),
      ...(folders.length === 1 ? [`the folder “${folders[0]}”`] : folders.length > 1 ? [`${folders.length} folders`] : []),
    ].join(' and ');
    const detail = [
      ...(photos > 0 ? ['A photo’s JPEG and sidecars go with it.'] : []),
      ...(folders.length > 0 ? [`Everything in the folder${folders.length === 1 ? '' : 's'} goes too.`] : []),
      `Ctrl+Z puts ${photos + folders.length === 1 ? 'it' : 'them'} back.`,
      ...(isSynced ? ['This folder syncs with the cloud: they go there and on your other devices too.'] : []),
    ].join(' ');
    return this.ask({
      title: `Move ${what} to the Recycle Bin?`,
      detail,
      action: 'Move to Recycle Bin',
      canSkip: folders.length === 0,
    });
  }

  /** Asks before something is done; null: it isn't to be. */
  ask(question: Omit<RecycleQuestion, 'answer'>): Promise<{ dontAskAgain: boolean } | null> {
    return new Promise((resolve) => {
      this.question = {
        ...question,
        answer: (choice) => {
          this.question = null;
          this.changed();
          resolve(choice);
        },
      };
      this.changed();
    });
  }

  /** Whether [folder] is in a cloud service's folder. */
  private async isSynced(folder: string): Promise<boolean> {
    const { files } = this.hosts;
    const clouds = (await files.places().catch(() => [])).filter((place) => place.kind === 'cloud');
    for (let path: string | null = folder; path !== null; path = files.paths.parent(path)) {
      if (clouds.some((cloud) => files.paths.same(cloud.path, path!))) return true;
    }
    return false;
  }

  /** The app is closing: what is still unsaved goes to disk first; asks when it couldn't. */
  async saveBeforeQuit(): Promise<QuitQuestion | null> {
    await this.culling.finishWrites();
    if (this.actions.exporting?.isRunning) {
      return { message: 'Photos are still being exported. The ones that are done are safe.', confirmLabel: 'Quit Anyway' };
    }
    const { unsaved } = this.culling;
    if (unsaved === 0) return null;
    return { message: `The ratings or turns of ${SelectionSummary.counted(unsaved, 'photo')} couldn’t be saved.`, confirmLabel: 'Quit Anyway' };
  }

  /** The browser has other photos, or another order. While another folder opens, the viewer stays with the photo it shows. */
  private photosChanged(): void {
    const { browser, viewer, compare, hosts: { files: { paths } } } = this;
    if (compare.isOpen) compare.replace(browser.visible);
    const folder = viewer.current && paths.parent(viewer.current.path);
    if (folder != null && browser.folder !== null && paths.same(folder, browser.folder)) viewer.replace(browser.visible);
  }

  /** Follows changes made elsewhere: new photos, or another app's ratings. */
  private async watch(folder: string): Promise<void> {
    const { files } = this.hosts;
    if (!files.can.watch || (this.watched !== null && files.paths.same(this.watched, folder))) return;
    this.unwatch?.();
    this.unwatch = null;
    this.watched = folder;
    // Refused (some network shares): the folder is shown all the same.
    const stop = await files.watch(folder, (change) => void this.folderChanged(folder, change)).catch(() => () => {});
    if (this.watched === folder) this.unwatch = stop;
    else stop();
  }

  private async folderChanged(folder: string, change: FileChange): Promise<void> {
    const { browser, culling, images, hosts: { files } } = this;
    if (this.watched !== folder) return;
    // The app's own writes and moves aren't news.
    const others = (names: ReadonlySet<string>) => new Set([...names].filter((name) => !culling.isOwnChange(name)));
    const structural = others(change.structural);
    const modified = others(change.modified);
    const isPhoto = (name: string) => PhotoFileType.of(name) !== null;
    const isSidecar = (name: string) => name.toLowerCase().endsWith('.xmp');
    const photos = [...modified].filter(isPhoto);
    for (const name of photos) images.forget(files.paths.join(folder, name));
    const unnamed = change.structural.size === 0 && change.modified.size === 0;
    // Names without an extension may be folders; other apps' temporary files have one that says nothing to us.
    const listed = [...structural].some((name) => isPhoto(name) || isSidecar(name) || this.mayBeFolder(name));
    if (unnamed || listed || photos.length > 0) {
      await browser.reload();
      if (listed || unnamed) browser.refreshTree();
    } else {
      const changed = new Set([...modified].filter(isSidecar));
      if (changed.size > 0) await culling.refresh(changed);
    }
  }

  private mayBeFolder(name: string): boolean {
    return !name.includes('.') || this.browser.subfolders.some((path) => this.hosts.files.paths.name(path) === name);
  }
}
