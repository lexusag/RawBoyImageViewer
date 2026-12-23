import type { FileHost } from '../host/index.ts';
import { embeddedPreview } from '../imaging/index.ts';
import { CropRect, DevelopEdits, DevelopGeometry, EmbeddedPreviews, FileSource, Orientation, Rating, XmpSidecar } from '../kit/index.ts';
import type { BrowsePhoto } from './browser/FolderScanner.ts';
import { Observable } from './Observable.ts';

/** What a photo's sidecars say about it. */
export interface SidecarFacts {
  rating: Rating;
  /** The orientation to show the photo in, when it isn't the file's own. */
  orientation?: number;
  crop?: CropRect;
}

const NOTHING: SidecarFacts = { rating: Rating.none };

/** Folders have thousands of sidecars, and each is a trip to the host. */
const AT_ONCE = 8;

/**
 * The open folder's ratings, turns and crops, read from its sidecars: the reading half of the Mac's `CullingStore`. A photo
 * may have several sidecars: each thing comes from the first one that has it.
 */
export class Sidecars extends Observable {
  /** Ratings, turns or crops are other ones now. */
  onRead?: () => void;
  private facts = new Map<string, SidecarFacts>();
  private photos = new Map<string, BrowsePhoto>();
  private folder: string | null = null;
  private generation = 0;

  constructor(private readonly host: FileHost) {
    super();
  }

  rating(id: string): Rating {
    return this.facts.get(id)?.rating ?? Rating.none;
  }

  orientation(id: string): number | undefined {
    return this.facts.get(id)?.orientation;
  }

  /** The crop as shown: inside the photo. */
  crop(id: string): CropRect | undefined {
    return this.facts.get(id)?.crop;
  }

  has(id: string): boolean {
    return (this.photos.get(id)?.group.sidecars.length ?? 0) > 0;
  }

  /** Reads all sidecars of [photos] in [folder]. What was known about the same folder stays until then. */
  async load(folder: string, photos: readonly BrowsePhoto[]): Promise<void> {
    if (folder !== this.folder) this.facts = new Map();
    this.folder = folder;
    this.photos = new Map(photos.map((p) => [p.id, p]));
    this.generation++;
    this.changed();
    await this.read(photos);
    // Photos that went, or lost their sidecars.
    this.facts = new Map([...this.facts].filter(([id]) => this.has(id)));
  }

  /** Reads the sidecars named [names] again, after another app wrote them. */
  async refresh(names: ReadonlySet<string>): Promise<void> {
    await this.read([...this.photos.values()].filter((p) => p.group.sidecars.some((s) => names.has(s))));
  }

  private async read(photos: readonly BrowsePhoto[]): Promise<void> {
    const { folder, generation } = this;
    const waiting = photos.filter((p) => p.group.sidecars.length > 0);
    if (!folder || waiting.length === 0) return;
    const read = new Map<string, SidecarFacts>();
    const next = async () => {
      for (let photo = waiting.pop(); photo; photo = waiting.pop()) read.set(photo.id, await this.factsOf(folder, photo));
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    if (generation !== this.generation) return;
    for (const [id, facts] of read) this.facts.set(id, facts);
    this.changed();
    this.onRead?.();
  }

  private async factsOf(folder: string, photo: BrowsePhoto): Promise<SidecarFacts> {
    const texts: string[] = [];
    for (const name of photo.group.sidecars) {
      try {
        texts.push(new TextDecoder().decode(await this.host.readFile(this.host.paths.join(folder, name))));
      } catch {
        // Gone, or open in another app: the photo is shown without it.
      }
    }
    const first = <T>(read: (text: string) => T | null) => texts.map(read).find((value) => value !== null) ?? undefined;
    const facts: SidecarFacts = {
      ...NOTHING,
      rating: first((t) => (XmpSidecar.hasRating(t) ? XmpSidecar.read(t) : null)) ?? Rating.none,
      orientation: first(XmpSidecar.readOrientation),
    };
    const geometry = first((t) => {
      const json = XmpSidecar.readDevelop(t);
      return json === null ? null : DevelopEdits.geometry(json);
    });
    if (!geometry) return facts;
    // RawBoy's own turn wins over tiff:Orientation: RawBoy is the editor, and it doesn't keep that field.
    const own = await this.fileOrientation(photo);
    const wanted = Orientation.exif(Orientation.compose(Orientation.fromExif(own), DevelopGeometry.orientation(geometry)));
    if (wanted !== own || facts.orientation !== undefined) facts.orientation = wanted;
    const crop = CropRect.insideFrame(geometry.crop);
    if (!CropRect.isFull(crop)) facts.crop = crop;
    return facts;
  }

  /** 1 where the file doesn't say, or where asking would download it. */
  private async fileOrientation({ path, type, size, onlineOnly }: BrowsePhoto): Promise<number> {
    if (onlineOnly || type === 'video') return 1;
    try {
      if (type === 'raw') return (await embeddedPreview(this.host, path, size))?.orientation ?? 1;
      return (await EmbeddedPreviews.jpegOrientation(new FileSource(size ?? 0, (at, length) => this.host.readRange(path, at, length)))) || 1;
    } catch {
      return 1;
    }
  }
}
