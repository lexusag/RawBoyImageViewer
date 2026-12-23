import type { ImageKind, LoadedImage } from '../../imaging/index.ts';
import { CropRect, PrefetchPlan, type PhotoFileType, type Size2D, type ViewerCommand } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { Observable } from '../Observable.ts';
import { ratingText } from '../culling/describe.ts';
import { Keys, setting } from '../settings.ts';
import { EdgePanels } from './EdgePanels.ts';
import { PhotoZoom, ZOOM_STEP } from './PhotoZoom.ts';

/** While a key is held, photos fly past: only the one it stops on is decoded. */
const SETTLE_MS = 40;
/** Loading shows after this long: most photos are there before. */
const SPINNER_MS = 150;

/** The picture on screen. */
export interface ShownPhoto {
  readonly photo: BrowsePhoto;
  /** At the screen's size, or a raw's embedded one. */
  readonly preview: LoadedImage;
  readonly crop: CropRect;
  /** The orientation it was asked for in: a sidecar's. */
  readonly orientation: number | undefined;
}

/** A note over the photo; [id] is another one for each, so that the same words can come again. */
export interface Flash {
  readonly id: number;
  readonly text: string;
}

/** The viewer: the photos it steps through, the one on screen, loading and prefetching, and what every command does. */
export class ViewerSession extends Observable {
  readonly zoom = new PhotoZoom();
  readonly panels: EdgePanels;
  isOpen = false;
  /** Over the whole display, rather than in the window. */
  fillsScreen = false;
  photos: readonly BrowsePhoto[] = [];
  index = 0;
  /** Stays on screen until the next photo is there. */
  shown: ShownPhoto | null = null;
  /** Every pixel of [shown], once zooming in asked for it. */
  full: LoadedImage | null = null;
  isLoading = false;
  /** Clipped highlights red and crushed shadows blue. */
  showClipping = false;
  /** Why there is no picture. */
  error: string | null = null;
  flash: Flash = { id: 0, text: '' };
  /** The photo to go back to in the browser. */
  onClose?: (id: string | null) => void;

  private forward = true;
  /** Raised for every photo: what was loaded for an earlier one is dropped. */
  private generation = 0;
  private askedForFull = false;
  private readonly stopWatchingDisplays: () => void;

  constructor(private readonly app: AppModel) {
    super();
    this.panels = new EdgePanels(app.hosts.settings);
    let wasFit = true;
    this.zoom.onChange = () => {
      this.loadFullIfNeeded();
      if (wasFit !== this.zoom.isFit) this.changed();
      wasFit = this.zoom.isFit;
    };
    this.zoom.onLabel = (label) => this.say(label);
    this.stopWatchingDisplays = app.hosts.shell?.windows.onDisplaysChanged(() => this.isOpen && this.fitToDisplay()) ?? (() => {});
  }

  dispose(): void {
    this.close();
    this.stopWatchingDisplays();
  }

  get current(): BrowsePhoto | null {
    return this.photos[this.index] ?? null;
  }

  /** There is a display to fill, and the host leaves it to the viewer. */
  get canFillScreen(): boolean {
    return this.app.hosts.shell !== undefined && !this.app.options.viewerInHostWindow;
  }

  /** Raws can be developed here, instead of showing the camera's JPEG. */
  get canDevelop(): boolean {
    return this.app.hosts.raws !== undefined;
  }

  get realPreview(): boolean {
    return this.canDevelop && setting(this.app.hosts.settings, Keys.realPreview, false);
  }

  /** The photo's full size, as cropped, once it is known. */
  get shownSize(): Size2D | null {
    const { shown } = this;
    if (!shown || shown.photo.id !== this.current?.id) return null;
    const { width, height } = (this.full ?? shown.preview).fullSize;
    return { width: Math.round(width * CropRect.width(shown.crop)), height: Math.round(height * CropRect.height(shown.crop)) };
  }

  /** Shows [photos] (the browser's, in its order) from [id] on. */
  open(photos: readonly BrowsePhoto[], id: string): void {
    const pictures = photos.filter(isPicture);
    const at = pictures.findIndex((p) => p.id === id);
    if (at < 0) return;
    this.photos = pictures;
    this.index = at;
    this.forward = true;
    this.fitToDisplay();
    if (!this.isOpen) {
      this.isOpen = true;
      if (this.canFillScreen) this.setFillsScreen(true);
    }
    this.showCurrent();
  }

  close(): void {
    if (!this.isOpen) return;
    const id = this.current?.id ?? null;
    this.isOpen = false;
    this.generation++;
    this.panels.rest();
    if (this.fillsScreen) this.setFillsScreen(false);
    this.show(null);
    this.photos = [];
    this.isLoading = false;
    this.error = null;
    this.flash = { id: this.flash.id, text: '' };
    this.changed();
    this.onClose?.(id);
  }

  /**
   * The browser has other photos now, or the same ones in another order: goes on with the photo on screen, else with the one in
   * its place.
   */
  replace(photos: readonly BrowsePhoto[]): void {
    if (!this.isOpen) return;
    const pictures = photos.filter(isPicture);
    if (pictures.length === 0) return this.close();
    const { current } = this;
    const rest = new Set(pictures.map((p) => p.id));
    // The next one that is still there, else the last before it.
    const kept = [...this.photos.slice(this.index), ...this.photos.slice(0, this.index).reverse()].find((p) => rest.has(p.id));
    this.photos = pictures;
    this.index = Math.max(0, pictures.findIndex((p) => p.id === kept?.id));
    const now = this.current;
    if (now?.id !== current?.id || now?.modified !== current?.modified || now?.size !== current?.size) this.showCurrent();
    else this.changed();
  }

  /** Sidecars were read: the photo may be turned or cropped another way. */
  sidecarsChanged(): void {
    const { shown, current } = this;
    if (!this.isOpen || !shown || shown.photo.id !== current?.id) return;
    const { culling } = this.app;
    const crop = culling.crop(current.id) ?? CropRect.full;
    if (shown.orientation !== culling.orientation(current.id)) this.showCurrent();
    else if (JSON.stringify(shown.crop) !== JSON.stringify(crop)) {
      this.shown = { ...shown, crop };
      this.zoom.setPhoto(shown.preview.fullSize, crop);
    }
    this.changed();
  }

  /** A short note over the photo. */
  say(text: string): void {
    this.flash = { id: this.flash.id + 1, text };
    this.changed();
  }

  handle(command: ViewerCommand): void {
    if (!this.isOpen) return;
    const { culling } = this.app;
    switch (command.kind) {
      case 'next': return this.go(this.index + 1);
      case 'previous': return this.go(this.index - 1);
      case 'first': return this.go(0);
      case 'last': return this.go(this.photos.length - 1);
      case 'go': return this.go(command.to);
      case 'toggleZoom': return this.zoom.toggle();
      case 'zoomIn': return this.zoom.by(ZOOM_STEP);
      case 'zoomOut': return this.zoom.by(1 / ZOOM_STEP);
      case 'dismiss': return this.panels.close() ? undefined : this.close();
      case 'close': return this.close();
      case 'toggleFullScreen': return this.canFillScreen ? this.setFillsScreen(!this.fillsScreen) : undefined;
      case 'togglePanel': return this.panels.toggle(command.edge);
      case 'togglePin': return this.panels.togglePin(command.edge);
      case 'toggleChrome': return this.panels.toggleChrome();
      case 'toggleRealPreview': return this.toggleRealPreview();
      case 'revealFile': {
        const { files } = this.app.hosts;
        if (this.current && files.can.reveal) void files.reveal(this.current.path).catch(() => {});
        return;
      }
      case 'toggleClipping': {
        this.showClipping = !this.showClipping;
        return this.say(this.showClipping ? 'Clipping shown (J)' : 'Clipping hidden (J)');
      }
      case 'setStars': return this.rate((ids) => culling.setStars(ids, command.stars));
      case 'toggleFlag': return this.rate((ids) => culling.toggleFlag(ids, command.flag));
      case 'unflag': return this.rate((ids) => culling.clearFlag(ids));
      case 'rotate': return this.current ? void culling.rotate([this.current.id], command.clockwise) : undefined;
      case 'undo': return void this.undo();
      case 'moveToTrash': return void this.recycle();
      // The rest comes with cropping and the file actions (W4.9, W4.10).
    }
  }

  /** Shows the photo called [id], if it is among them. */
  goTo(id: string): void {
    const at = this.photos.findIndex((p) => p.id === id);
    if (at >= 0) this.go(at);
  }

  /** Rates the photo on screen, says so, and goes on to the next one when that is wanted. */
  private rate(change: (ids: string[]) => void): void {
    const { current, app } = this;
    if (!current) return;
    change([current.id]);
    if (!this.isOpen) return;
    this.say(ratingText(app.culling.rating(current.id)) || 'Not rated');
    // A rating filter may have taken it out already, and shown the next one.
    if (setting(app.hosts.settings, Keys.autoAdvance, true) && this.current?.id === current.id) this.go(this.index + 1);
  }

  private async undo(): Promise<void> {
    const { culling } = this.app;
    const { message } = culling;
    if (!(await this.app.undo())) return this.say('Nothing to undo');
    if (this.isOpen) this.say(culling.message !== null && culling.message !== message ? culling.message : 'Undone');
  }

  private async recycle(): Promise<void> {
    const { current, app } = this;
    if (current && (await app.recycle([current.id])) && this.isOpen && app.culling.message) this.say(app.culling.message);
  }

  private go(to: number): void {
    const index = Math.min(Math.max(to, 0), this.photos.length - 1);
    if (index === this.index) return;
    this.forward = index > this.index;
    this.index = index;
    this.showCurrent();
  }

  private toggleRealPreview(): void {
    if (!this.canDevelop) return;
    const on = !this.realPreview;
    this.app.hosts.settings.set(Keys.realPreview, on);
    this.say(on ? 'Raws developed (R)' : 'Camera previews (R)');
    this.showCurrent();
  }

  private setFillsScreen(on: boolean): void {
    this.fillsScreen = on;
    this.changed();
    const { windows } = this.app.hosts.shell!;
    // Refused: the viewer still has the whole window.
    void (on ? windows.enterFullScreen() : windows.leaveFullScreen()).catch(() => {});
  }

  /** Previews are as large as the display, so that a photo is sharp at fit whichever way it is turned. */
  private fitToDisplay(): void {
    // Tests of the logic have no display.
    if (typeof screen === 'undefined') return;
    this.app.images.setPreviewPixels(Math.round(Math.max(screen.width, screen.height) * devicePixelRatio));
  }

  private kind({ type }: { type: PhotoFileType }, full: boolean): ImageKind {
    if (type === 'raw' && this.realPreview) return full ? 'developedFull' : 'developed';
    return full ? 'full' : 'preview';
  }

  private showCurrent(): void {
    const { current: photo } = this;
    if (!photo) return;
    const generation = ++this.generation;
    this.askedForFull = false;
    this.error = null;
    this.changed();
    void this.load(photo, generation).finally(() => generation === this.generation && this.prefetch(photo));
  }

  private async load(photo: BrowsePhoto, generation: number): Promise<void> {
    const { images, culling } = this.app;
    const orientation = culling.orientation(photo.id);
    const kind = this.kind(photo, false);
    let preview = images.cached(photo.path, kind, orientation);
    if (!preview) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      if (generation !== this.generation) return;
      const spinner = setTimeout(() => generation === this.generation && this.setLoading(true), SPINNER_MS);
      try {
        preview = await images.image(photo.path, kind, orientation);
      } catch (e) {
        if (generation !== this.generation) return;
        this.error = `Can't show ${photo.id}: ${e instanceof Error ? e.message : String(e)}`;
        this.show(null);
        return;
      } finally {
        clearTimeout(spinner);
      }
      if (generation !== this.generation) return preview.release();
    }
    this.show({ photo, preview, orientation, crop: culling.crop(photo.id) ?? CropRect.full });
    // Its sidecar was read, or it was turned, while it loaded.
    if (culling.orientation(photo.id) !== orientation) this.showCurrent();
  }

  /** Puts [next] on screen, or nothing, and frees what was there. */
  private show(next: ShownPhoto | null): void {
    this.full?.release();
    this.shown?.preview.release();
    this.full = null;
    this.shown = next;
    this.isLoading = false;
    this.zoom.setPhoto(next && next.preview.fullSize, next?.crop);
    this.changed();
  }

  /** Neighbours that are on this computer; from the cloud only the very next ones. */
  private prefetch(photo: BrowsePhoto): void {
    const { photos, index, forward, app } = this;
    const order = PrefetchPlan.order({ current: index, count: photos.length, forward });
    const items = order.filter((i) => Math.abs(i - index) === 1 || !photos[i].onlineOnly).map((i) => photos[i]);
    void app.images.prefetch(items.map(({ id, path }) => ({ path, orientation: app.culling.orientation(id) })), this.kind(photo, false));
  }

  /** Zoomed in further than the preview has detail for. */
  private loadFullIfNeeded(): void {
    const { shown, zoom } = this;
    if (!shown || this.askedForFull || shown.preview.isFullResolution) return;
    const { width, height, fullSize } = shown.preview;
    if (zoom.devicePixels > (Math.max(width, height) / Math.max(fullSize.width, fullSize.height)) * 1.01) void this.loadFull(shown);
  }

  private async loadFull({ photo, orientation, crop }: ShownPhoto): Promise<void> {
    this.askedForFull = true;
    const { generation } = this;
    this.setLoading(true);
    // The preview, enlarged, is better than nothing.
    const full = await this.app.images.image(photo.path, this.kind(photo, true), orientation).catch(() => null);
    if (generation !== this.generation) return full?.release();
    this.isLoading = false;
    this.full = full;
    if (full) this.zoom.setPhoto(full.fullSize, crop, true);
    this.changed();
  }

  private setLoading(on: boolean): void {
    this.isLoading = on;
    this.changed();
  }
}

const isPicture = ({ type }: BrowsePhoto) => type !== 'video';
