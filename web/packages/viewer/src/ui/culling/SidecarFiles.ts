import { HostError, type FileHost } from '../../host/index.ts';
import {
  DevelopEdits, DevelopGeometry, Orientation, Rating, XmpSidecar, type CropRect,
} from '../../kit/index.ts';

/** What a photo's sidecars say about it. */
export interface SidecarFacts {
  readonly rating: Rating;
  /** The orientation to show the photo in (EXIF 1 to 8), when it isn't the file's own: turned here, or in Lightroom. */
  readonly orientation?: number;
  /** RawBoy's crop as it is written: its extended canvas reaches past the photo. */
  readonly crop?: CropRect;
  /** RawBoy's edits are in there: the photo's turn is kept in RawBoy's fields too. */
  readonly hasDevelop: boolean;
  /** RawBoy straightened it: its crop is measured in a frame the viewer can't draw. */
  readonly isStraightened?: boolean;
}

export const NO_FACTS: SidecarFacts = { rating: Rating.none, hasDevelop: false };

/** What to write; what isn't given stays as the sidecar has it. */
export interface SidecarChange {
  readonly rating?: Rating;
  /** The turn as `tiff:Orientation` (null: the file's own) and, for a photo RawBoy edited or cropped, RawBoy's way. */
  readonly turn?: { readonly orientation: number | null; readonly geometry: DevelopGeometry | null };
}

// Fatal, and a byte order mark kept: what is written back has to be what was read.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const SidecarFiles = {
  /**
   * What the sidecars [names] in [folder] say: each thing from the first one that has it, as RawBoy reads them.
   * [fileOrientation] gives the photo's own orientation, asked for only when RawBoy's turn counts from it.
   */
  async read(host: FileHost, folder: string, names: readonly string[], fileOrientation: () => Promise<number>): Promise<SidecarFacts> {
    if (names.length === 0) return NO_FACTS;
    const texts: string[] = [];
    for (const name of names) {
      try {
        texts.push(decoder.decode(await host.readFile(host.paths.join(folder, name))));
      } catch {
        // Gone, damaged, or open in another app: the photo is shown without it.
      }
    }
    const first = <T>(read: (text: string) => T | null) => texts.map(read).find((value) => value !== null) ?? undefined;
    const rating = first((t) => (XmpSidecar.hasRating(t) ? XmpSidecar.read(t) : null)) ?? Rating.none;
    const orientation = first(XmpSidecar.readOrientation);
    const geometry = first((t) => {
      const json = XmpSidecar.readDevelop(t);
      return json === null ? null : DevelopEdits.geometry(json);
    });
    if (!geometry) return { rating, orientation, hasDevelop: false };
    // RawBoy's own turn wins over tiff:Orientation: RawBoy is the editor, and it doesn't keep that field.
    const own = await fileOrientation();
    const turned = Orientation.exif(Orientation.compose(Orientation.fromExif(own), DevelopGeometry.orientation(geometry)));
    return {
      rating,
      orientation: turned !== own || orientation !== undefined ? turned : undefined,
      crop: geometry.crop,
      hasDevelop: true,
      isStraightened: geometry.isStraightened,
    };
  },

  /**
   * Writes [change] into each of [names] in [folder] (a photo may have several sidecars), making a new one only when there is
   * something to keep. Gives the names written. Everything else in them stays; one that can't be read is never overwritten.
   */
  async write(host: FileHost, folder: string, names: readonly string[], { rating, turn }: SidecarChange): Promise<string[]> {
    const written: string[] = [];
    for (const name of names) {
      const path = host.paths.join(folder, name);
      const old = await textAt(host, path);
      const develop = turn?.geometry ? DevelopEdits.write(old && XmpSidecar.readDevelop(old), turn.geometry) : null;
      const isWorthKeeping = (rating && Rating.isRated(rating)) || (turn && turn.orientation !== null) || develop !== null;
      if (old === null && !isWorthKeeping) continue;
      let text = old;
      if (rating) text = XmpSidecar.write(text, rating);
      if (turn) text = XmpSidecar.writeOrientation(text, turn.orientation);
      if (turn?.geometry) text = XmpSidecar.writeDevelop(text, develop);
      if (text === null) continue;
      if (text !== old) await host.writeFileAtomic(path, new TextEncoder().encode(text));
      written.push(name);
    }
    return written;
  },
};

/** The text of the file at [path]; null only when there is none. */
async function textAt(host: FileHost, path: string): Promise<string | null> {
  let bytes: Uint8Array;
  try {
    bytes = await host.readFile(path);
  } catch (e) {
    if (e instanceof HostError && e.code === 'notFound') return null;
    throw e;
  }
  return decoder.decode(bytes);
}
