/** A crop as RawBoy keeps it: edges as fractions (0 to 1) of the rotated (and, in RawBoy, straightened) frame. */
export interface CropRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const CropRect = {
  full: { left: 0, top: 0, right: 1, bottom: 1 } as CropRect,
  isFull: (r: CropRect): boolean => r.left <= 0 && r.top <= 0 && r.right >= 1 && r.bottom >= 1,
};
