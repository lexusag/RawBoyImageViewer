import type { LoadedImage } from '../../imaging/index.ts';
import { CropRect, type ViewerCommand } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { Observable } from '../Observable.ts';
import type { StageTarget } from '../viewer/PhotoStage.ts';
import { PhotoZoom } from '../viewer/PhotoZoom.ts';
import { needsFull } from '../viewer/ViewerSession.ts';
import type { CompareSession } from './CompareSession.ts';

const NO_MARGINS = { left: 0, right: 0, top: 0, bottom: 0 };

/** One of the photos side by side. */
export class ComparePane extends Observable implements StageTarget {
  readonly zoom = new PhotoZoom();
  readonly navigates = false;
  readonly showClipping = false;
  readonly fades = false;
  readonly margins = NO_MARGINS;
  preview: LoadedImage | null = null;
  full: LoadedImage | null = null;
  isLoading = false;
  /** Why there is no picture. */
  error: string | null = null;
  photo: BrowsePhoto;
  private orientation: number | undefined;
  private crop = CropRect.full;
  /** Raised for every picture asked for: an earlier one is dropped. */
  private generation = 0;
  private askedForFull = false;
  /** Aborted when what is loaded for it isn't wanted any more. */
  private wanted = new AbortController();

  constructor(private readonly app: AppModel, private readonly session: CompareSession, photo: BrowsePhoto) {
    super();
    this.photo = photo;
    this.zoom.onChange = () => {
      if (this.preview && !this.askedForFull && needsFull(this.preview, this.zoom)) void this.loadFull();
    };
    this.zoom.onMoved = () => session.zoomed(this);
    this.zoom.onLabel = (label) => session.say(label);
    void this.load();
  }

  /** Another photo takes this place, or a newer picture of the same one. */
  show(photo: BrowsePhoto): void {
    this.photo = photo;
    void this.load();
  }

  /** Its sidecar was read, or it was turned or cropped. */
  sidecarsChanged(): void {
    const { culling } = this.app;
    const { id } = this.photo;
    if (culling.orientation(id) !== this.orientation || JSON.stringify(culling.crop(id) ?? CropRect.full) !== JSON.stringify(this.crop)) void this.load();
  }

  close(): void {
    this.generation++;
    this.wanted.abort();
    this.free();
    this.changed();
  }

  handle(command: ViewerCommand): void {
    this.session.handle(command);
  }

  tapped(): void {
    this.session.choose(this);
  }

  clicked(): void {
    this.session.choose(this);
  }

  say(text: string): void {
    this.session.say(text);
  }

  private async load(): Promise<void> {
    const { app: { images, culling, viewer }, photo } = this;
    const generation = ++this.generation;
    this.orientation = culling.orientation(photo.id);
    this.crop = culling.crop(photo.id) ?? CropRect.full;
    this.isLoading = true;
    this.error = null;
    this.changed();
    const kind = viewer.kind(photo, false);
    this.wanted.abort();
    const { signal } = (this.wanted = new AbortController());
    try {
      const preview = images.cached(photo.path, kind, this.orientation) ?? (await images.image(photo.path, kind, this.orientation, signal));
      if (generation !== this.generation) return preview.release();
      this.free();
      this.preview = preview;
      this.zoom.setPhoto(preview.fullSize, this.crop);
      // It comes in at the zoom the others have.
      this.zoom.apply(this.session.shared);
    } catch (e) {
      if (generation !== this.generation) return;
      this.free();
      this.error = `Can't show ${photo.id}: ${e instanceof Error ? e.message : String(e)}`;
    }
    this.isLoading = false;
    this.changed();
  }

  private async loadFull(): Promise<void> {
    const { app: { images, viewer }, photo, generation } = this;
    this.askedForFull = true;
    // The preview, enlarged, is better than nothing.
    const full = await images.image(photo.path, viewer.kind(photo, true), this.orientation, this.wanted.signal).catch(() => null);
    if (generation !== this.generation) return full?.release();
    this.full = full;
    if (full) this.zoom.setPhoto(full.fullSize, this.crop, true);
    this.changed();
  }

  private free(): void {
    this.preview?.release();
    this.full?.release();
    this.preview = this.full = null;
    this.askedForFull = false;
    this.zoom.setPhoto(null);
  }
}
