import { clamp, type Point2D, type Size2D } from './Geometry.ts';

/**
 * A crop as RawBoy keeps it: edges as fractions (0 to 1) of the rotated (and, in RawBoy, straightened) frame. RawBoy's Extend
 * canvas puts edges outside the photo (below 0, above 1): kept as they are, shown as `CropRect.insideFrame`.
 */
export interface CropRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const CropRect = {
  full: { left: 0, top: 0, right: 1, bottom: 1 } as CropRect,
  /** Exactly the photo: a crop reaching past it is an edit too. */
  isFull: (r: CropRect): boolean => r.left === 0 && r.top === 0 && r.right === 1 && r.bottom === 1,
  /** The part of the crop on the photo, which is all a viewer can show. */
  insideFrame(r: CropRect): CropRect {
    const inside = { left: Math.max(r.left, 0), top: Math.max(r.top, 0), right: Math.min(r.right, 1), bottom: Math.min(r.bottom, 1) };
    return inside.right > inside.left && inside.bottom > inside.top ? inside : CropRect.full;
  },
  width: (r: CropRect): number => r.right - r.left,
  height: (r: CropRect): number => r.bottom - r.top,
};

export type CropHandle = 'move' | 'left' | 'top' | 'right' | 'bottom' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

const ASPECTS = ['free', 'original', '1:1', '5:4', '4:3', '3:2', '16:9', '2:1', '2.39:1'] as const;

/** The crop tool's aspect ratios (RawBoy's list), long side : short side; the orientation is chosen separately. */
export type CropAspect = (typeof ASPECTS)[number];

export const CropAspect = {
  allCases: ASPECTS,

  label(aspect: CropAspect, portrait: boolean): string {
    if (aspect === 'free') return 'Free';
    if (aspect === 'original') return 'Original';
    return portrait ? aspect.split(':').reverse().join(':') : aspect;
  },

  /** Width / height in pixels, or null for free. */
  ratio(aspect: CropAspect, frame: Size2D, portrait: boolean): number | null {
    if (aspect === 'free') return null;
    if (aspect === 'original') {
      const r = frame.width / frame.height;
      return portrait ? Math.min(r, 1 / r) : Math.max(r, 1 / r);
    }
    const [long, short] = aspect.split(':').map(Number);
    return portrait ? short / long : long / short;
  },
};

/** Smallest crop side in frame pixels. */
const MIN_PIXELS = 64;

/** The crop with these edges in pixels of [frame], cut to it. */
const fromPixels = (left: number, top: number, right: number, bottom: number, frame: Size2D): CropRect => ({
  left: clamp(left / frame.width, 0, 1),
  top: clamp(top / frame.height, 0, 1),
  right: clamp(right / frame.width, 0, 1),
  bottom: clamp(bottom / frame.height, 0, 1),
});

/** The crop after turning the picture by [quarterTurns] clockwise quarter turns. */
function rotate(crop: CropRect, quarterTurns: number): CropRect {
  let c = crop;
  // Clockwise: frame point (x, y) moves to (1 - y, x).
  for (let i = ((quarterTurns % 4) + 4) % 4; i > 0; i--) c = { left: 1 - c.bottom, top: c.left, right: 1 - c.top, bottom: c.right };
  return c;
}

/** The crop after mirroring the picture left-right. */
const mirror = (r: CropRect): CropRect => ({ ...r, left: 1 - r.right, right: 1 - r.left });

/**
 * The crop to keep when the crop tool, which shows [stored] inside the frame, ends with [crop] after turning the photo by
 * [quarterTurns]: [stored] turned along when the tool left it alone, so an extended canvas survives.
 */
function afterTool(crop: CropRect, stored: CropRect, quarterTurns = 0): CropRect {
  const turned = rotate(stored, quarterTurns);
  const shown = CropRect.insideFrame(turned);
  const untouched = (['left', 'top', 'right', 'bottom'] as const).every((edge) => Math.abs(crop[edge] - shown[edge]) < 1e-6);
  return untouched ? turned : crop;
}

/**
 * [r] reshaped to [ratio] (width / height in pixels) with about the same area, around the same centre, inside the frame.
 * Null ratio = free: [r] unchanged.
 */
function withAspect(r: CropRect, ratio: number | null, frame: Size2D): CropRect {
  if (ratio === null) return r;
  const { width: fw, height: fh } = frame;
  const area = CropRect.width(r) * fw * CropRect.height(r) * fh;
  const wanted = Math.sqrt(area * ratio);
  const w = wanted * Math.min(1, fw / wanted, fh / (wanted / ratio));
  const h = w / ratio;
  const cx = clamp(((r.left + r.right) / 2) * fw, w / 2, fw - w / 2);
  const cy = clamp(((r.top + r.bottom) / 2) * fh, h / 2, fh - h / 2);
  return fromPixels(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, frame);
}

/**
 * [start] after dragging [handle] by [delta] in frame fractions, kept inside the frame, at least [minPixels] wide and high,
 * and at [ratio] (width / height in pixels) when not null.
 */
function drag(start: CropRect, handle: CropHandle, delta: Point2D, ratio: number | null, frame: Size2D): CropRect {
  const { width: fw, height: fh } = frame;
  const minW = Math.min(MIN_PIXELS, fw);
  const minH = Math.min(MIN_PIXELS, fh);
  const l = start.left * fw;
  const t = start.top * fh;
  const r = start.right * fw;
  const b = start.bottom * fh;
  const mx = delta.x * fw;
  const my = delta.y * fh;

  if (handle === 'move') {
    const ox = clamp(mx, -l, fw - r);
    const oy = clamp(my, -t, fh - b);
    return fromPixels(l + ox, t + oy, r + ox, b + oy, frame);
  }
  const movesLeft = handle === 'left' || handle === 'topLeft' || handle === 'bottomLeft';
  const movesRight = handle === 'right' || handle === 'topRight' || handle === 'bottomRight';
  const movesTop = handle === 'top' || handle === 'topLeft' || handle === 'topRight';
  const movesBottom = handle === 'bottom' || handle === 'bottomLeft' || handle === 'bottomRight';

  if (ratio === null) {
    return fromPixels(
      movesLeft ? clamp(l + mx, 0, r - minW) : l,
      movesTop ? clamp(t + my, 0, b - minH) : t,
      movesRight ? clamp(r + mx, l + minW, fw) : r,
      movesBottom ? clamp(b + my, t + minH, fh) : b,
      frame,
    );
  }
  // Anchor: the opposite edge (or corner); a single edge keeps the other axis centred.
  const ax = movesLeft ? r : movesRight ? l : (l + r) / 2;
  const ay = movesTop ? b : movesBottom ? t : (t + b) / 2;
  const wantW = movesLeft || movesRight ? Math.abs((movesLeft ? l : r) + mx - ax) : 0;
  const wantH = movesTop || movesBottom ? Math.abs((movesTop ? t : b) + my - ay) : 0;
  // Room around the anchor, per axis (both halves when that axis stays centred).
  const roomW = movesLeft ? ax : movesRight ? fw - ax : 2 * Math.min(ax, fw - ax);
  const roomH = movesTop ? ay : movesBottom ? fh - ay : 2 * Math.min(ay, fh - ay);
  const room = Math.min(roomW, roomH * ratio);
  const w = Math.min(Math.max(wantW, wantH * ratio, minW, minH * ratio), room);
  const h = w / ratio;
  const left = movesLeft ? ax - w : movesRight ? ax : ax - w / 2;
  const top = movesTop ? ay - h : movesBottom ? ay : ay - h / 2;
  return fromPixels(left, top, left + w, top + h, frame);
}

/**
 * The handle of [r] under the frame point [at], with the grab distances [tolerance] (both in fractions): corners first, then
 * edges, then inside = move. Null outside the crop.
 */
function handle(r: CropRect, at: Point2D, tolerance: Point2D): CropHandle | null {
  const { x, y } = at;
  if (x < r.left - tolerance.x || x > r.right + tolerance.x || y < r.top - tolerance.y || y > r.bottom + tolerance.y) return null;
  const nearLeft = Math.abs(x - r.left) <= tolerance.x;
  const nearRight = Math.abs(x - r.right) <= tolerance.x;
  const nearTop = Math.abs(y - r.top) <= tolerance.y;
  const nearBottom = Math.abs(y - r.bottom) <= tolerance.y;
  if (nearTop && nearLeft) return 'topLeft';
  if (nearTop && nearRight) return 'topRight';
  if (nearBottom && nearLeft) return 'bottomLeft';
  if (nearBottom && nearRight) return 'bottomRight';
  if (nearLeft) return 'left';
  if (nearRight) return 'right';
  if (nearTop) return 'top';
  if (nearBottom) return 'bottom';
  return 'move';
}

export const CropMath = { minPixels: MIN_PIXELS, rotate, mirror, afterTool, withAspect, drag, handle };
