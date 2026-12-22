/**
 * An EXIF orientation as what it does to the stored pixels: mirror left-right first (when [mirrored]), then turn
 * [quarterTurns] × 90° clockwise. Composing and inverting them is how a rotation is added on top of a photo's own
 * orientation.
 */
export interface Orientation {
  readonly mirrored: boolean;
  /** 0 to 3, clockwise. */
  readonly quarterTurns: number;
}

const of = (mirrored: boolean, quarterTurns: number): Orientation => ({ mirrored, quarterTurns: ((quarterTurns % 4) + 4) % 4 });

/** By EXIF/TIFF Orientation, 1 to 8. */
const byExif = [of(false, 0), of(true, 0), of(false, 2), of(true, 2), of(true, 3), of(false, 1), of(true, 1), of(false, 3)];

/** EXIF/TIFF Orientation 1 to 8 (anything else: up). */
const fromExif = (exif: number): Orientation => byExif[exif - 1] ?? byExif[0];

/** [first], then [next] (Swift's `first.then(next)`; a constant with a `then` would pass for a promise). */
const compose = (first: Orientation, next: Orientation): Orientation => of(
  first.mirrored !== next.mirrored,
  next.mirrored ? next.quarterTurns - first.quarterTurns : next.quarterTurns + first.quarterTurns,
);

const inverse = (o: Orientation): Orientation => (o.mirrored ? o : of(false, -o.quarterTurns));

export const Orientation = {
  of,
  fromExif,
  exif: (o: Orientation): number =>
    byExif.findIndex((e) => e.mirrored === o.mirrored && e.quarterTurns === o.quarterTurns) + 1,
  /** The photo's width and height swap. */
  isQuarterTurned: (o: Orientation): boolean => o.quarterTurns % 2 === 1,
  compose,
  inverse,
  /** What a sidecar's `tiff:Orientation` ([sidecar]) adds on top of the photo's own orientation ([file]). */
  delta: (file: number, sidecar: number): Orientation => compose(inverse(fromExif(file)), fromExif(sidecar)),
  up: of(false, 0),
  clockwise: of(false, 1),
  anticlockwise: of(false, 3),
};
