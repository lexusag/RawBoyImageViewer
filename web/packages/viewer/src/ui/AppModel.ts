import type { FileChange, FileHost, SettingsStore, ShellHost, Unsubscribe } from '../host/index.ts';
import { ImageStore, ThumbnailStore, type PictureHost, type RawDeveloper } from '../imaging/index.ts';
import { PhotoFileType } from '../kit/index.ts';
import { BrowserModel } from './browser/BrowserModel.ts';
import { Observable } from './Observable.ts';
import { cacheLimitMB, Keys, setting } from './settings.ts';
import { Sidecars } from './Sidecars.ts';
import { ViewerSession } from './viewer/ViewerSession.ts';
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
}

/** Everything the browser and the viewer share. The app that shows them makes it and keeps it. */
export class AppModel extends Observable {
  readonly sidecars: Sidecars;
  readonly browser: BrowserModel;
  readonly thumbnails: ThumbnailStore;
  readonly images: ImageStore;
  readonly viewer: ViewerSession;
  options: ViewerOptions;
  private unwatch: Unsubscribe | null = null;
  private watched: string | null = null;
  private readonly stopListening: Unsubscribe;

  constructor(readonly hosts: ViewerHosts, options: Partial<ViewerOptions> = {}) {
    super();
    const { files, settings, pictures } = hosts;
    this.options = { ...defaultOptions, ...options };
    this.sidecars = new Sidecars(files);
    this.browser = new BrowserModel(files, settings, this.sidecars);
    this.thumbnails = new ThumbnailStore(hosts);
    this.images = new ImageStore(hosts);
    this.viewer = new ViewerSession(this);
    this.sidecars.onRead = () => {
      this.browser.ratingsChanged();
      this.viewer.sidecarsChanged();
    };
    this.browser.onPhotos = () => this.photosChanged();
    this.viewer.onClose = (id) => {
      if (this.browser.visible.some((photo) => photo.id === id)) this.browser.select(id!);
    };
    this.browser.onLoad = (folder) => void this.watch(folder);
    const applyLimit = () => void pictures.limitThumbnailCache(cacheLimitMB(settings) * 1_000_000).catch(() => {});
    applyLimit();
    this.stopListening = settings.onChange((key) => key === Keys.cacheLimitMB && applyLimit());
  }

  /** The app is done with it: frees the pictures and stops watching. */
  dispose(): void {
    this.stopListening();
    this.viewer.dispose();
    this.unwatch?.();
    this.unwatch = null;
    this.watched = null;
    this.thumbnails.clear();
    this.images.clear();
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
    else this.viewer.close();
  }

  /** Shows [folder] in the browser, closing the viewer. */
  browse(folder: string): Promise<void> {
    this.viewer.close();
    return this.browser.load(folder);
  }

  /** What a double click or Enter does with a photo: the viewer, on the browser's photos in its order. */
  openPhoto(id: string): void {
    this.browser.select(id);
    // The viewer shows pictures only.
    if (this.browser.current?.type !== 'video') this.viewer.open(this.browser.visible, id);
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

  /** The browser has other photos, or another order. While another folder opens, the viewer stays with the photo it shows. */
  private photosChanged(): void {
    const { browser, viewer, hosts: { files: { paths } } } = this;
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

  private async folderChanged(folder: string, { structural, modified }: FileChange): Promise<void> {
    const { browser, sidecars, images, hosts: { files } } = this;
    if (this.watched !== folder) return;
    const isPhoto = (name: string) => PhotoFileType.of(name) !== null;
    const isSidecar = (name: string) => name.toLowerCase().endsWith('.xmp');
    const photos = [...modified].filter(isPhoto);
    for (const name of photos) images.forget(files.paths.join(folder, name));
    const unnamed = structural.size === 0 && modified.size === 0;
    // Names without an extension may be folders; other apps' temporary files have one that says nothing to us.
    const listed = [...structural].some((name) => isPhoto(name) || isSidecar(name) || this.mayBeFolder(name));
    if (unnamed || listed || photos.length > 0) {
      await browser.reload();
      if (listed || unnamed) browser.refreshTree();
    } else {
      const changed = new Set([...modified].filter(isSidecar));
      if (changed.size > 0) await sidecars.refresh(changed);
    }
  }

  private mayBeFolder(name: string): boolean {
    return !name.includes('.') || this.browser.subfolders.some((path) => this.hosts.files.paths.name(path) === name);
  }
}
