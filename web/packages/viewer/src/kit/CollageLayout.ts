import { clamp, Rect2D, type Point2D, type Size2D } from './Geometry.ts';

/** The output size of a collage, in pixels. */
export type CollageCanvas = Size2D;

const minSide = 200;
const maxSide = 8000;

const canvas = (width: number, height: number): CollageCanvas => ({
  width: clamp(Math.round(width), minSide, maxSide),
  height: clamp(Math.round(height), minSide, maxSide),
});

/** What the size sheet offers besides Custom. */
const presets: readonly { readonly name: string; readonly canvas: CollageCanvas }[] = [
  { name: 'Square 1:1', canvas: canvas(1080, 1080) },
  { name: 'Portrait 4:5', canvas: canvas(1080, 1350) },
  { name: 'Portrait 3:4', canvas: canvas(1440, 1920) },
  { name: 'Portrait 2:3', canvas: canvas(1080, 1620) },
  { name: 'Story 9:16', canvas: canvas(1080, 1920) },
  { name: 'Landscape 4:3', canvas: canvas(1440, 1080) },
  { name: 'Landscape 3:2', canvas: canvas(1620, 1080) },
  { name: 'Landscape 1.91:1', canvas: canvas(1080, 566) },
];

const sameCanvas = (a: CollageCanvas, b: CollageCanvas) => a.width === b.width && a.height === b.height;

export const CollageCanvas = {
  minSide,
  maxSide,
  presets,

  /** Whole pixels, each side held between [minSide] and [maxSide]. */
  of: canvas,

  aspect: (c: CollageCanvas): number => c.width / c.height,

  /** The preset's name for this size, or null for a custom one. */
  presetName: (c: CollageCanvas): string | null => presets.find((p) => sameCanvas(p.canvas, c))?.name ?? null,
};

/**
 * One photo on the collage: [frame] is in canvas pixels, y down. The photo fills the frame (cropped at the edges, never
 * stretched).
 */
export interface CollageItem {
  readonly id: string;
  readonly frame: Rect2D;
  /**
   * Which part of the photo shows when it overflows the frame: 0 to 1 on each axis, (0.5, 0.5) = centred, (0, 0) = the
   * top left edge of the photo against the frame's.
   */
  readonly focus: Point2D;
}

const centred: Point2D = { x: 0.5, y: 0.5 };

export const CollageItem = {
  centred,
  of: (id: string, frame: Rect2D, focus: Point2D = centred): CollageItem => ({ id, frame, focus }),
};

/** The eight resize handles of a frame. */
export type CollageHandle =
  | 'topLeft' | 'top' | 'topRight' | 'right' | 'bottomRight' | 'bottom' | 'bottomLeft' | 'left';

/** The edges each handle moves: -1 the left or top one, 1 the right or bottom one, 0 neither. */
const moves: Record<CollageHandle, readonly [x: -1 | 0 | 1, y: -1 | 0 | 1]> = {
  topLeft: [-1, -1],
  top: [0, -1],
  topRight: [1, -1],
  right: [1, 0],
  bottomRight: [1, 1],
  bottom: [0, 1],
  bottomLeft: [-1, 1],
  left: [-1, 0],
};

export const CollageHandle = {
  allCases: Object.keys(moves) as readonly CollageHandle[],

  /** The handle's position on [r]. */
  point(handle: CollageHandle, r: Rect2D): Point2D {
    const [x, y] = moves[handle];
    return { x: r.x + (r.width * (x + 1)) / 2, y: r.y + (r.height * (y + 1)) / 2 };
  },
};

/** Where a pointer press on the collage lands. */
export type CollageHit =
  | { readonly kind: 'body'; readonly id: string }
  | { readonly kind: 'handle'; readonly id: string; readonly handle: CollageHandle };

/**
 * A collage: photos placed on a canvas of a chosen size over a background colour. Items are in drawing order (the last
 * one is on top). The functions that change a layout return a new one.
 */
export interface CollageLayout {
  readonly canvas: CollageCanvas;
  readonly items: readonly CollageItem[];
  /**
   * The space between photos, in canvas pixels: every photo is drawn this much smaller (half on each side), so photos
   * that touch are one gap apart and the canvas edge gets half a gap.
   */
  readonly gap: number;
  /** The background (the frame colour) as #rrggbb. */
  readonly background: string;
}

/** Smallest width or height a frame can be dragged to, in canvas pixels. */
const minFrame = 60;
/** Nearest edge or centre line a drag snaps to, in canvas pixels. */
const snapDistance = 12;

const make = (options: Partial<CollageLayout> & Pick<CollageLayout, 'canvas'>): CollageLayout => ({
  items: [],
  gap: 24,
  background: '#ffffff',
  ...options,
});

/** The row count whose cells are closest to the photos' own shapes ([mean] aspect), so little is cropped. */
function bestRows(count: number, mean: number, { width, height }: CollageCanvas): number {
  let best = 1;
  let bestScore = Infinity;
  for (let rows = 1; rows <= count; rows++) {
    const cellAspect = width / Math.ceil(count / rows) / (height / rows);
    const score = Math.abs(Math.log(cellAspect / Math.max(0.05, mean)));
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = rows;
    }
  }
  return best;
}

/**
 * Tiles the photos (their pixel aspects, width / height, in [aspects]) in rows of near-equal counts. Order is kept;
 * frames are replaced.
 */
function arrange(layout: CollageLayout, aspects: readonly number[]): CollageLayout {
  const { width, height } = layout.canvas;
  const count = layout.items.length;
  if (count === 0) return layout;
  const mean = aspects.length === 0 ? 1 : aspects.reduce((sum, a) => sum + a, 0) / aspects.length;
  const rows = bestRows(count, mean, layout.canvas);
  const rowHeight = height / rows;
  // Rows hold count / rows photos, the first count % rows rows one more; each row's cells share its width.
  const frames = Array.from({ length: rows }, (_, row) => {
    const cells = Math.floor(count / rows) + (row < count % rows ? 1 : 0);
    const cellWidth = width / cells;
    return Array.from({ length: cells }, (_, column): Rect2D => (
      { x: column * cellWidth, y: row * rowHeight, width: cellWidth, height: rowHeight }));
  }).flat();
  return { ...layout, items: layout.items.map((item, i) => ({ ...item, frame: frames[i]! })) };
}

/**
 * How far to shift so the nearest of [values] lands on one of [targets], within [snapDistance]; 0 when none is close
 * enough.
 */
function snapOffset(values: readonly number[], targets: readonly number[]): number {
  let best: number | null = null;
  for (const value of values) {
    for (const target of targets) {
      const offset = target - value;
      if (Math.abs(offset) <= snapDistance && (best === null || Math.abs(offset) < Math.abs(best))) best = offset;
    }
  }
  return best ?? 0;
}

const framesWithout = (layout: CollageLayout, id: string) => layout.items.filter((i) => i.id !== id).map((i) => i.frame);

/** [start], [size] long, moved by [by] along one axis of a canvas [length] long, snapped to [lines]. */
function movedAlong(start: number, size: number, by: number, length: number, lines: readonly number[]): number {
  const inside = (v: number) => clamp(v, 0, Math.max(0, length - size));
  const at = inside(start + by);
  return inside(at + snapOffset([at, at + size / 2, at + size], [0, length / 2, length, ...lines]));
}

/** The edges [low] and [high] along one axis with the one [side] names (-1, 1; 0: neither) dragged by [by]. */
function resizedAlong(
  [low, high]: readonly [number, number], side: -1 | 0 | 1, by: number, length: number, lines: readonly number[],
): readonly [number, number] {
  if (side === 0) return [low, high];
  const dragged = (side < 0 ? low : high) + by;
  const snapped = dragged + snapOffset([dragged], [side < 0 ? 0 : length, ...lines]);
  return side < 0
    ? [Math.min(Math.max(0, snapped), high - minFrame), high]
    : [low, Math.max(Math.min(length, snapped), low + minFrame)];
}

/**
 * Where a photo of [image] size is drawn so it fills [frame] (the overflow cropped; [focus] picks which part shows,
 * centred by default).
 */
function coverRect(image: Size2D, frame: Rect2D, focus: Point2D = centred): Rect2D {
  if (!(image.width > 0 && image.height > 0)) return frame;
  const scale = Math.max(frame.width / image.width, frame.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: frame.x + (frame.width - width) * focus.x, y: frame.y + (frame.height - height) * focus.y, width, height };
}

export const CollageLayout = {
  minFrame,
  snapDistance,
  make,
  arrange,
  coverRect,

  /** A layout of [ids] (their pixel aspects in [aspects]) tiled over [canvas]. */
  arranged(photos: { ids: readonly string[]; aspects: readonly number[]; canvas: CollageCanvas; gap?: number }): CollageLayout {
    const { ids, aspects, canvas, gap = 24 } = photos;
    const items = ids.map((id) => CollageItem.of(id, { x: 0, y: 0, width: 1, height: 1 }));
    return arrange(make({ canvas, gap, items }), aspects);
  },

  /** What is drawn of [frame]: the frame shrunk by half the gap. */
  drawnFrame: (layout: CollageLayout, frame: Rect2D): Rect2D =>
    Rect2D.expanded(frame, -Math.min(layout.gap / 2, Math.min(frame.width, frame.height) / 4)),

  /** The same layout on another canvas: frames keep their place and size relative to it. */
  retarget(layout: CollageLayout, to: CollageCanvas): CollageLayout {
    if (sameCanvas(to, layout.canvas)) return layout;
    const sx = to.width / layout.canvas.width;
    const sy = to.height / layout.canvas.height;
    const scaled = (f: Rect2D): Rect2D => ({ x: f.x * sx, y: f.y * sy, width: f.width * sx, height: f.height * sy });
    return { ...layout, canvas: to, items: layout.items.map((item) => ({ ...item, frame: scaled(item.frame) })) };
  },

  item: (layout: CollageLayout, id: string): CollageItem | null => layout.items.find((i) => i.id === id) ?? null,

  /** Without the photo [id]. */
  remove: (layout: CollageLayout, id: string): CollageLayout => (
    { ...layout, items: layout.items.filter((i) => i.id !== id) }),

  /** With [id] on top of the others. */
  bringToFront(layout: CollageLayout, id: string): CollageLayout {
    const item = CollageLayout.item(layout, id);
    return item ? { ...layout, items: [...layout.items.filter((i) => i !== item), item] } : layout;
  },

  /**
   * What a press at [point] (canvas pixels) lands on: a handle of [selected] first (within [handleRadius]), then the
   * topmost frame under it.
   */
  hit(layout: CollageLayout, point: Point2D, press: { selected: string | null; handleRadius: number }): CollageHit | null {
    const { selected, handleRadius } = press;
    const item = selected === null ? null : CollageLayout.item(layout, selected);
    if (item) {
      const handle = CollageHandle.allCases.find((h) => {
        const p = CollageHandle.point(h, item.frame);
        return Math.abs(p.x - point.x) <= handleRadius && Math.abs(p.y - point.y) <= handleRadius;
      });
      if (handle) return { kind: 'handle', id: item.id, handle };
    }
    const under = layout.items.findLast((i) => Rect2D.contains(i.frame, point));
    return under ? { kind: 'body', id: under.id } : null;
  },

  /**
   * [start] moved by [dx], [dy], kept inside the canvas and snapped to the canvas edges and centre and to the other
   * photos' (all but [excluding]) edges and centres.
   */
  moved(layout: CollageLayout, start: Rect2D, drag: { dx: number; dy: number; excluding: string }): Rect2D {
    const others = framesWithout(layout, drag.excluding);
    const { width, height } = layout.canvas;
    const columns = others.flatMap((f) => [f.x, Rect2D.maxX(f), f.x + f.width / 2]);
    const rows = others.flatMap((f) => [f.y, Rect2D.maxY(f), f.y + f.height / 2]);
    return {
      x: movedAlong(start.x, start.width, drag.dx, width, columns),
      y: movedAlong(start.y, start.height, drag.dy, height, rows),
      width: start.width,
      height: start.height,
    };
  },

  /**
   * [start] with [handle] dragged by [dx], [dy]: the opposite edges stay, the frame stays inside the canvas, at least
   * [minFrame] across, and the dragged edges snap to the canvas' and the other photos' edges.
   */
  resized(
    layout: CollageLayout, start: Rect2D, drag: { handle: CollageHandle; dx: number; dy: number; excluding: string },
  ): Rect2D {
    const others = framesWithout(layout, drag.excluding);
    const { width, height } = layout.canvas;
    const [sideX, sideY] = moves[drag.handle];
    const columns = others.flatMap((f) => [f.x, Rect2D.maxX(f)]);
    const rows = others.flatMap((f) => [f.y, Rect2D.maxY(f)]);
    const [left, right] = resizedAlong([start.x, Rect2D.maxX(start)], sideX, drag.dx, width, columns);
    const [top, bottom] = resizedAlong([start.y, Rect2D.maxY(start)], sideY, drag.dy, height, rows);
    return { x: left, y: top, width: right - left, height: bottom - top };
  },

  /**
   * [focus] after the photo [image] inside [frame] is dragged by [dx], [dy] canvas pixels (the picture follows the
   * pointer; an axis with no overflow stays put).
   */
  panned(focus: Point2D, drag: { image: Size2D; frame: Rect2D; dx: number; dy: number }): Point2D {
    const cover = coverRect(drag.image, drag.frame);
    const along = (at: number, by: number, overflow: number) => clamp(overflow > 1e-9 ? at - by / overflow : at, 0, 1);
    return {
      x: along(focus.x, drag.dx, cover.width - drag.frame.width),
      y: along(focus.y, drag.dy, cover.height - drag.frame.height),
    };
  },
};
