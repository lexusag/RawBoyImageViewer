export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export const Point2D = { zero: { x: 0, y: 0 } as Point2D };

export interface Size2D {
  readonly width: number;
  readonly height: number;
}

export const Size2D = { zero: { width: 0, height: 0 } as Size2D };

/** A rectangle with y growing downwards (top-left origin). */
export interface Rect2D {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const Rect2D = {
  maxX: (r: Rect2D): number => r.x + r.width,
  maxY: (r: Rect2D): number => r.y + r.height,
  /** The edges count as inside. */
  contains: (r: Rect2D, p: Point2D): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height,
  /** Grown by [d] on every side (shrunk when negative). */
  expanded: (r: Rect2D, d: number): Rect2D => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d }),
};

/** [v] held between [low] and [high] ([high] wins when they cross). */
export const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
