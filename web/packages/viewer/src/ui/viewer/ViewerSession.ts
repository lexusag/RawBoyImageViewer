import { drawable, ExportOptions, type ImageKind, type LoadedImage } from '../../imaging/index.ts';
import { CropRect, Orientation, PrefetchPlan, type FileAction, type PhotoFileType, type Size2D, type ViewerCommand } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { Observable } from '../Observable.ts';
import { ratingText } from '../culling/describe.ts';
import { ExportSettings } from '../culling/ExportPlan.ts';
import { Keys, setting } from '../settings.ts';
import { CropTool } from './CropTool.ts';
import { EdgePanels, insets } from './EdgePanels.ts';
import type { Flash } from './FlashPill.tsx';
import type { StageTarget } from './PhotoStage.ts';
import { PhotoZoom, ZOOM_STEP } from './PhotoZoom.ts';
import { Slideshow } from './Slideshow.ts';

/** While a key is held, photos fly past: only the one it stops on is decoded. */
const SETTLE_MS = 40;
/** Loading shows after this long: most photos are there before. */
const SPINNER_MS = 150;
/** Around a photo that is cropped, so that its corners can be grabbed; below it is the tool's bar. */
const CROP_MARGIN = 28;
const CROP_BAR = 80;

/** The picture on screen. */
export interface ShownPhoto {
  readonly photo: BrowsePhoto;
  /** At the screen's size, or a raw's embedded one. */
  readonly preview: LoadedImage;
  readonly crop: CropRect;
  /** The orientation it was asked for in: a sidecar's. */
  readonly orientation: number | undefined;
}

/** The viewer: the photos it steps through, the one on screen, loading and prefetching, and what every command does. */
export class ViewerSession extends Observable implements StageTarget {
  readonly zoom = new PhotoZoom();
  readonly panels: EdgePanels;
  readonly slideshow: Slideshow;
  readonly navigates = true;
  isOpen = false;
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
  /** While the photo is cropped: it shows whole, and turned as in the tool. */
  cropTool: CropTool | null = null;
  /** The photo to go back to in the browser. */
  onClose?: (id: string | null) => void;

  private forward = true;
  /** Raised for every photo: what was loaded for an earlier one is dropped. */
  private generation = 0;
  private askedForFull = false;
  /** Aborted when what is loaded for the photo isn't wanted any more. */
  private wanted = new AbortController();
  /** How the photo is to show while it is cropped; undefined: as its file says. */
  private toolsOrientation: number | undefined;

  constructor(private readonly app: AppModel) {
    super();
    this.panels = new EdgePanels(app.hosts.settings);
    this.panels.subscribe(() => this.changed());
    this.slideshow = new Slideshow(app.hosts.settings, {
      count: () => this.photos.length,
      index: () => this.index,
      isLoading: () => this.error === null && this.shown?.photo.id !== this.current?.id,
      show: (index) => this.go(index, false),
      ended: () => {
        this.slideshow.stop();
        this.say('End of the slideshow');
      },
      changed: () => this.changed(),
    });
    let wasFit = true;
    this.zoom.onChange = () => {
      this.loadFullIfNeeded();
      // The crop is drawn over the photo's place.
      if (wasFit !== this.zoom.isFit || this.cropTool) this.changed();
      wasFit = this.zoom.isFit;
    };
    this.zoom.onLabel = (label) => this.say(label);
  }

  dispose(): void {
    this.close();
  }

  get current(): BrowsePhoto | null {
    return this.photos[this.index] ?? null;
  }

  // What `PhotoStage` draws.

  get preview(): LoadedImage | null {
    return this.shown?.preview ?? null;
  }

  get fades(): boolean {
    return this.slideshow.isRunning;
  }

  get margins(): StageTarget['margins'] {
    const beside = insets(this.panels.reserved);
    if (!this.cropTool) return { ...beside, bottom: 0 };
    return { left: beside.left + CROP_MARGIN, right: beside.right + CROP_MARGIN, top: beside.top + CROP_MARGIN, bottom: CROP_BAR };
  }

  tapped(): void {
    if (!this.panels.close()) this.panels.toggleChrome();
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
    this.endCrop();
    if (!this.isOpen) {
      this.isOpen = true;
      this.app.setFillsScreen(true);
    }
    this.slideshow.restart();
    this.showCurrent();
  }

  /** [keepsScreen]: something else fills it next. */
  close(keepsScreen = false): void {
    if (!this.isOpen) return;
    const id = this.current?.id ?? null;
    this.isOpen = false;
    this.generation++;
    this.panels.rest();
    this.slideshow.stop();
    this.cropTool = null;
    if (!keepsScreen) this.app.setFillsScreen(false);
    this.show(null);
    this.wants();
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
    const isSameShow = pictures.length === this.photos.length && pictures.every((p, i) => p.id === this.photos[i].id);
    this.photos = pictures;
    this.index = Math.max(0, pictures.findIndex((p) => p.id === kept?.id));
    if (!isSameShow) this.slideshow.restart();
    const now = this.current;
    if (now?.id !== current?.id) this.endCrop();
    if (now?.id !== current?.id || now?.modified !== current?.modified || now?.size !== current?.size) this.showCurrent();
    else this.changed();
  }

  /** Sidecars were read: the photo may be turned or cropped another way. */
  sidecarsChanged(): void {
    const { shown, current } = this;
    // The crop tool has its own say until it is done.
    if (!this.isOpen || this.cropTool || !shown || shown.photo.id !== current?.id) return;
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
    if (this.cropTool) return this.handleCropping(command, this.cropTool);
    switch (command.kind) {
      case 'next': return this.slideshow.isRunning ? this.slideshow.move(1) : this.go(this.index + 1);
      case 'previous': return this.slideshow.isRunning ? this.slideshow.move(-1) : this.go(this.index - 1);
      case 'first': return this.go(0);
      case 'last': return this.go(this.photos.length - 1);
      case 'go': return this.go(command.to);
      case 'toggleZoom': return this.zoom.toggle();
      case 'zoomIn': return this.zoom.by(ZOOM_STEP);
      case 'zoomOut': return this.zoom.by(1 / ZOOM_STEP);
      case 'dismiss': return this.panels.close() ? undefined : this.slideshow.isRunning ? this.toggleSlideshow() : this.close();
      case 'close': return this.close();
      case 'toggleFullScreen': return this.app.setFillsScreen(!this.app.fillsScreen);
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
      case 'toggleSlideshow': return this.toggleSlideshow();
      case 'compare': return this.current ? this.app.openCompare([this.current.id]) : undefined;
      case 'crop': return void this.startCrop();
      case 'file': return this.fileAction(command.action);
      case 'openInEditor': return this.outside(() => void this.app.actions.openInEditor());
    }
  }

  /** Before something else shows over the photo, or beside it. */
  private outside(action: () => void): void {
    if (this.slideshow.isRunning) this.toggleSlideshow();
    action();
  }

  private fileAction(action: FileAction): void {
    const { actions } = this.app;
    if (this.slideshow.isRunning) this.toggleSlideshow();
    switch (action.kind) {
      case 'export': return actions.export();
      case 'clipboard': return void actions.copy();
      case 'copyTo': return void actions.sendTo('copy');
      case 'moveTo': return void actions.sendTo('move');
      case 'sendToAuto': return action.as ? void actions.sendToAuto(action.as) : undefined;
      case 'sendToPacker': return void actions.sendToPacker();
      // The rest is for several photos.
    }
  }

  /** Puts the picture on screen on the clipboard, turned and cropped as it shows. */
  copyPicture(): void {
    const { shown } = this;
    if (!shown || shown.photo.id !== this.current?.id) return;
    const { preview: { width, height }, crop } = shown;
    const preview = shown.preview.retain();
    const png = async () => {
      try {
        const image = await drawable(preview);
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(CropRect.width(crop) * width)), Math.max(1, Math.round(CropRect.height(crop) * height)));
        canvas.getContext('2d')!.drawImage(image, -Math.round(crop.left * width), -Math.round(crop.top * height));
        image.close();
        return await canvas.convertToBlob({ type: 'image/png' });
      } finally {
        preview.release();
      }
    };
    // Asked for at once, while the key press still counts as the user's wish.
    navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })])
      .then(() => this.say('Copied picture'), () => this.say('Couldn’t copy the picture'));
  }

  /** What is in the crop tool, for an export: [asCopy] at once, beside the photo, at full size; else its window asks how. */
  exportCrop(asCopy: boolean): void {
    const { cropTool: tool, current: photo, app: { actions, hosts: { settings } } } = this;
    if (!tool || !photo) return;
    const request = { photos: [{ photo, orientation: this.toolsOrientation, crop: tool.crop }], folders: [] };
    if (!asCopy) return actions.askExport(request);
    const { quality } = ExportSettings.options(settings);
    void actions.startExport(request, { ...ExportOptions.defaults, longEdge: null, quality, nameSuffix: '_crop' }, { kind: 'same' });
  }

  /** Shows the photo called [id], if it is among them. */
  goTo(id: string): void {
    const at = this.photos.findIndex((p) => p.id === id);
    if (at >= 0) this.go(at);
  }

  /** What still works while the photo is cropped. */
  private handleCropping(command: ViewerCommand, tool: CropTool): void {
    switch (command.kind) {
      case 'rotate': return tool.turn(command.clockwise);
      case 'dismiss': return this.cancelCrop();
      case 'toggleFullScreen': return this.app.setFillsScreen(!this.app.fillsScreen);
    }
  }

  /** The turned photo of the crop tool is on screen. */
  get showsToolsTurn(): boolean {
    return this.shown !== null && this.shown.orientation === this.toolsOrientation;
  }

  private async startCrop(): Promise<void> {
    const { shown, current, generation, app: { culling } } = this;
    if (!shown || !current || shown.photo.id !== current.id) return;
    if (culling.isStraightened(current.id)) return this.say('Straightened in RawBoy: crop it there');
    let orientation = await culling.orientationShown(current.id);
    if (generation !== this.generation || this.cropTool || !this.isOpen) return;
    if (orientation === null) return this.say(`${current.id} couldn’t be read to crop it`);
    this.slideshow.stop();
    this.panels.close();
    this.toolsOrientation = shown.orientation;
    const crop = culling.crop(current.id) ?? CropRect.full;
    this.cropTool = new CropTool(crop, shown.preview.fullSize);
    this.cropTool.onTurn = (clockwise) => {
      const turn = clockwise ? Orientation.clockwise : Orientation.anticlockwise;
      orientation = Orientation.exif(Orientation.compose(Orientation.fromExif(orientation!), turn));
      this.toolsOrientation = orientation;
      this.showCurrent();
    };
    this.shown = { ...shown, crop: CropRect.full };
    this.zoom.setPhoto((this.full ?? shown.preview).fullSize, CropRect.full);
    this.changed();
  }

  /** Keeps the crop, and the turn made with it. */
  async finishCrop(): Promise<void> {
    const { cropTool: tool, current, app: { culling } } = this;
    if (!tool || !current) return;
    const { message } = culling;
    // Meanwhile the photo stays as the tool shows it.
    await culling.setCrop(current.id, tool.crop, this.toolsOrientation);
    if (this.cropTool !== tool) return;
    this.cancelCrop();
    if (culling.message !== null && culling.message !== message) this.say(culling.message);
    else this.say(CropRect.isFull(tool.crop) ? 'Not cropped' : 'Cropped (RawBoy reads it too)');
  }

  /** Enter keeps the crop. */
  enter(): boolean {
    if (!this.cropTool) return false;
    void this.finishCrop();
    return true;
  }

  /** Drops the crop and the turns made in the tool. */
  cancelCrop(): void {
    this.endCrop();
    this.sidecarsChanged();
    // A turn was still loading.
    if (this.shown?.photo.id !== this.current?.id) this.showCurrent();
  }

  private endCrop(): void {
    this.cropTool = null;
    this.changed();
  }

  /** Starts a slideshow with the photo on screen, or stops it. */
  toggleSlideshow(): void {
    if (this.slideshow.isRunning) {
      this.slideshow.stop();
      return this.say('Slideshow stopped');
    }
    if (this.photos.length < 2) return;
    this.panels.close();
    this.zoom.toFit();
    this.slideshow.start();
    this.say('Slideshow · S or Esc to stop');
  }

  /** Rates the photo on screen, says so, and goes on to the next one when that is wanted. */
  private rate(change: (ids: string[]) => void): void {
    const { current, app } = this;
    if (!current) return;
    change([current.id]);
    if (!this.isOpen) return;
    this.say(ratingText(app.culling.rating(current.id)) || 'Not rated');
    // A rating filter may have taken it out already, and shown the next one.
    if (setting(app.hosts.settings, Keys.autoAdvance, true) && this.current?.id === current.id) this.handle({ kind: 'next' });
  }

  private async undo(): Promise<void> {
    const { culling } = this.app;
    const { message } = culling;
    if (!(await this.app.undo())) return this.say('Nothing to undo');
    if (this.isOpen) this.say(culling.message !== null && culling.message !== message ? culling.message : 'Undone');
  }

  private async recycle(): Promise<void> {
    const { current, app } = this;
    this.slideshow.stop();
    this.changed();
    if (current && (await app.recycle([current.id])) && this.isOpen && app.culling.message) this.say(app.culling.message);
  }

  private go(to: number, isByHand = true): void {
    const index = Math.min(Math.max(to, 0), this.photos.length - 1);
    if (index === this.index) return;
    this.forward = index > this.index;
    this.index = index;
    if (isByHand) this.slideshow.jumped(index);
    this.showCurrent();
  }

  private toggleRealPreview(): void {
    if (!this.canDevelop) return;
    if (this.current?.type !== 'raw') return this.say('Not a raw: nothing to develop');
    const on = !this.realPreview;
    this.app.hosts.settings.set(Keys.realPreview, on);
    this.say(on ? 'Raws developed (R)' : 'Camera previews (R)');
    this.showCurrent();
  }

  /** Which picture of a photo to ask the store for: every pixel of it, or one for the display. */
  kind({ type }: { type: PhotoFileType }, full: boolean): ImageKind {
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
    void this.load(photo, generation).finally(() => generation === this.generation && this.prefetch());
  }

  private orientation({ id }: BrowsePhoto): number | undefined {
    return this.cropTool ? this.toolsOrientation : this.app.culling.orientation(id);
  }

  /** Stops everything that is loaded or developed for earlier photos; gives the signal for the next one's. */
  private wants(): AbortSignal {
    this.wanted.abort();
    this.wanted = new AbortController();
    void this.app.images.prefetch([]);
    return this.wanted.signal;
  }

  private async load(photo: BrowsePhoto, generation: number): Promise<void> {
    const { images, culling } = this.app;
    const orientation = this.orientation(photo);
    const kind = this.kind(photo, false);
    let preview = images.cached(photo.path, kind, orientation);
    if (!preview) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      if (generation !== this.generation) return;
      const spinner = setTimeout(() => generation === this.generation && this.setLoading(true), SPINNER_MS);
      // Asked for before the earlier ones stop: it may be the one being loaded ahead.
      const wanted = new AbortController();
      this.app.hosts.crashes?.note(`Viewer: ${photo.id} (${kind})`);
      const loading = images.image(photo.path, kind, orientation, wanted.signal);
      this.wants();
      this.wanted = wanted;
      try {
        preview = await loading;
      } catch (e) {
        if (generation !== this.generation) return;
        this.error = `Can't show ${photo.id}: ${e instanceof Error ? e.message : String(e)}`;
        this.show(null);
        return;
      } finally {
        clearTimeout(spinner);
      }
      if (generation !== this.generation) return preview.release();
    } else this.wants();
    this.show({ photo, preview, orientation, crop: (!this.cropTool && culling.crop(photo.id)) || CropRect.full });
    this.slideshow.arrived();
    // Its sidecar was read, or it was turned, while it loaded.
    if (this.orientation(photo) !== orientation) this.showCurrent();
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
  private prefetch(): void {
    const { photos, index, forward, app } = this;
    const slide = this.slideshow.next;
    const order = slide !== undefined ? [slide] : PrefetchPlan.order({ current: index, count: photos.length, forward });
    const items = order.filter((i) => i === slide || Math.abs(i - index) === 1 || !photos[i].onlineOnly).map((i) => photos[i]);
    void app.images.prefetch(items.map(({ id, path, type }) => ({ path, orientation: app.culling.orientation(id), kind: this.kind({ type }, false) })));
  }

  /** Zoomed in further than the preview has detail for. */
  private loadFullIfNeeded(): void {
    const { shown, zoom } = this;
    if (shown && !this.askedForFull && needsFull(shown.preview, zoom)) void this.loadFull(shown);
  }

  private async loadFull({ photo, orientation, crop }: ShownPhoto): Promise<void> {
    this.askedForFull = true;
    const { generation } = this;
    this.setLoading(true);
    this.app.hosts.crashes?.note(`Viewer: all of ${photo.id}`);
    // The preview, enlarged, is better than nothing.
    const full = await this.app.images.image(photo.path, this.kind(photo, true), orientation, this.wanted.signal).catch(() => null);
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

/** Whether [zoom] is in further than [preview] has detail for. */
export function needsFull({ isFullResolution, width, height, fullSize, standsIn }: LoadedImage, zoom: PhotoZoom): boolean {
  // Whole, the camera's picture will do, and stays the camera's.
  if (standsIn && zoom.isFit) return false;
  return !isFullResolution && zoom.devicePixels > (Math.max(width, height) / Math.max(fullSize.width, fullSize.height)) * 1.01;
}

export const isPicture = ({ type }: BrowsePhoto) => type !== 'video';
