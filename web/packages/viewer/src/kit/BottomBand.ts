import { clamp, Rect2D, type Point2D } from './Geometry.ts';
import type { ViewerCommand } from './ViewerCommand.ts';

/** The band's share of the photo area's height, kept between [minHeight] and [maxHeight]. */
const fraction = 0.12;
const minHeight = 48;
const maxHeight = 160;

const height = (area: Rect2D): number => clamp(area.height * fraction, minHeight, maxHeight);

/**
 * The band along the bottom of the photo area: its left half goes to the previous photo, its right half to the next.
 * Only while the photo fits: zoomed in, dragging there pans.
 */
export const BottomBand = {
  fraction,
  minHeight,
  maxHeight,
  /** How long a held button waits before repeating, and then between steps, in seconds. */
  repeatDelay: 0.4,
  repeatInterval: 0.12,

  height,

  /** `previous` or `next` for [p] in the band of [area] (y down), else null. */
  command(p: Point2D, area: Rect2D): ViewerCommand | null {
    if (!Rect2D.contains(area, p) || p.y < Rect2D.maxY(area) - height(area)) return null;
    return { kind: p.x < area.x + area.width / 2 ? 'previous' : 'next' };
  },
};
