import { collageJpeg, drawable, Exporter, loadPreview, type ImagingHosts } from '../../imaging/index.ts';
import { CollageCanvas, CollageItem, CollageLayout, CropRect } from '../../kit/index.ts';
import { Observable } from '../Observable.ts';
import type { ExportRequest } from './ExportPlan.ts';

/** The subfolder collages go to. */
const FOLDER = '_collages';
/** Longest edge of the photos while the collage is made. */
const PREVIEW_PIXELS = 1400;
/** The same for the file: larger ones wouldn't fit in memory together. */
const MOST_PIXELS = 6000;

type CollagePhoto = ExportRequest['photos'][number];

/** The collage being made: the photos' pictures and their layout, and what the window's buttons do. */
export class CollageModel extends Observable {
  layout = CollageLayout.make({ canvas: CollageCanvas.presets[0].canvas });
  quality = 0.92;
  readonly images = new Map<string, ImageBitmap>();
  /** The photo whose frame has handles. */
  selected: string | null = null;
  isLoading = true;
  isSaving = false;
  /** About how large the file would be, once that is known. */
  bytes: number | null = null;
  error: string | null = null;
  readonly destination: string;
  private isClosed = false;
  private isEstimating = false;
  private estimateIsOld = false;

  constructor(private readonly hosts: ImagingHosts, private readonly photos: ExportRequest['photos'], folder: string) {
    super();
    this.destination = hosts.files.paths.join(folder, FOLDER);
  }

  /** Reads the photos, then tiles them. */
  async load(): Promise<void> {
    const missing: string[] = [];
    for (const item of this.photos) {
      const image = await this.picture(item, PREVIEW_PIXELS);
      if (this.isClosed) return image?.close();
      if (image) this.images.set(item.photo.id, image);
      else missing.push(item.photo.id);
    }
    if (missing.length > 0) this.error = `Couldn’t read ${missing.join(', ')}`;
    this.isLoading = false;
    this.arrange();
  }

  /** The pictures take memory: they go with the window. */
  dispose(): void {
    this.isClosed = true;
    for (const image of this.images.values()) image.close();
    this.images.clear();
  }

  /** [photo] as it is shown, turned and cropped; null when it can't be read. */
  private async picture({ photo: { path }, orientation, crop }: CollagePhoto, maxPixels: number): Promise<ImageBitmap | null> {
    try {
      const picture = await loadPreview(this.hosts, path, { maxPixels, orientation });
      try {
        const whole = await drawable(picture);
        if (!crop || CropRect.isFull(crop)) return whole;
        const { width, height } = whole;
        const cut = await createImageBitmap(
          whole, Math.round(crop.left * width), Math.round(crop.top * height),
          Math.max(1, Math.round(CropRect.width(crop) * width)), Math.max(1, Math.round(CropRect.height(crop) * height)),
        );
        whole.close();
        return cut;
      } finally {
        picture.release();
      }
    } catch {
      return null;
    }
  }

  setLayout(layout: CollageLayout): void {
    this.layout = layout;
    this.changed();
    void this.estimate();
  }

  setQuality(quality: number): void {
    this.quality = quality;
    this.changed();
    void this.estimate();
  }

  /** Changes the item called [id]. */
  setItem(id: string, change: Partial<CollageItem>): void {
    this.setLayout({ ...this.layout, items: this.layout.items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
  }

  select(id: string | null): void {
    this.selected = id;
    this.changed();
  }

  /** Puts every photo back in an even grid; size, gap and colour stay. */
  arrange(): void {
    const { canvas, gap, background } = this.layout;
    const aspects = [...this.images.values()].map(({ width, height }) => width / height);
    this.selected = null;
    this.setLayout({ ...CollageLayout.arranged({ ids: [...this.images.keys()], aspects, canvas, gap }), background });
  }

  remove(id: string): void {
    if (this.selected === id) this.selected = null;
    this.setLayout(CollageLayout.remove(this.layout, id));
  }

  /** Makes the file in memory to see how large it is; while it does, any number of changes ask for one more. */
  private async estimate(): Promise<void> {
    if (this.isLoading) return;
    this.estimateIsOld = true;
    if (this.isEstimating) return;
    this.isEstimating = true;
    while (this.estimateIsOld && !this.isClosed) {
      this.estimateIsOld = false;
      const { layout, images, quality } = this;
      this.bytes = layout.items.length === 0 ? null : await collageJpeg(layout, images, quality).then((jpeg) => jpeg.length, () => null);
      this.changed();
    }
    this.isEstimating = false;
  }

  /** Writes the collage and gives its path; null when that failed, and [error] says why. */
  async save(): Promise<string | null> {
    const { layout, quality, destination, hosts: { files } } = this;
    if (this.isSaving || layout.items.length === 0) return null;
    this.isSaving = true;
    this.error = null;
    this.changed();
    const images = new Map<string, ImageBitmap>();
    try {
      const maxPixels = Math.min(MOST_PIXELS, Math.max(layout.canvas.width, layout.canvas.height));
      for (const item of this.photos) {
        const { id } = item.photo;
        if (!CollageLayout.item(layout, id)) continue;
        const image = maxPixels <= PREVIEW_PIXELS ? null : await this.picture(item, maxPixels);
        if (image) images.set(id, image);
      }
      const jpeg = await collageJpeg(layout, new Map([...this.images, ...images]), quality);
      await files.mkdir(destination);
      return await Exporter.writeNew(files, destination, 'Collage', jpeg);
    } catch (e) {
      this.error = `Couldn’t save it: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    } finally {
      for (const image of images.values()) image.close();
      this.isSaving = false;
      this.changed();
    }
  }
}
