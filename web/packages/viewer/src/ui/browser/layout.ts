import type { Rect2D } from '../../kit/index.ts';

const clamp = (value: number, [low, high]: readonly [number, number]) => Math.min(Math.max(value, low), high);

/** From, to. */
export type Range = readonly [number, number];

/** The Mac's `BrowserLayout`: how wide the panes are. */
export interface BrowserLayout {
  sidebarWidth: number;
  mainWidth: number;
  previewWidth: number;
  contentWidth: number;
  /** How far each edge can be dragged now. */
  sidebarRange: Range;
  previewRange: Range;
}

const DIVIDER = 1;
const MIN_CONTENT = 260;
const MIN_MAIN_WITHOUT_PREVIEW = 420;
const SIDEBAR: Range = [160, 480];
const PREVIEW: Range = [220, 760];

export const BrowserLayout = {
  minContentWidth: MIN_CONTENT,
  previewRange: PREVIEW,
  /** Below these widths the toolbar and the rating bar wrap onto two rows. */
  toolbarSingleRow: 1120,
  ratingBarSingleRow: 880,

  /**
   * The panes in a browser [total] wide, so that neither the sidebar nor the preview crushes the grid. The widths that were
   * wished for aren't changed: a wider window brings them back.
   */
  resolve(total: number, wished: { sidebar: number; preview: number }, showPreview: boolean): BrowserLayout {
    const minMain = showPreview ? MIN_CONTENT + DIVIDER + PREVIEW[0] : MIN_MAIN_WITHOUT_PREVIEW;
    const sidebarMin = Math.min(SIDEBAR[0], Math.max(0, total * 0.3));
    const sidebarRange: Range = [sidebarMin, Math.max(sidebarMin, Math.min(SIDEBAR[1], total - DIVIDER - minMain))];
    const sidebarWidth = clamp(wished.sidebar, sidebarRange);
    const mainWidth = Math.max(total - sidebarWidth - DIVIDER, 0);
    if (!showPreview) {
      return { sidebarWidth, mainWidth, previewWidth: 0, contentWidth: mainWidth, sidebarRange, previewRange: PREVIEW };
    }
    const previewMin = Math.min(PREVIEW[0], Math.max(0, (mainWidth - DIVIDER) * 0.5));
    const previewRange: Range = [previewMin, Math.max(previewMin, Math.min(PREVIEW[1], mainWidth - DIVIDER - MIN_CONTENT))];
    const previewWidth = clamp(wished.preview, previewRange);
    return { sidebarWidth, mainWidth, previewWidth, contentWidth: Math.max(mainWidth - previewWidth - DIVIDER, 0), sidebarRange, previewRange };
  },
};

/** Equal cells in rows: where each is, so that only those in view have to exist. The list is a grid of one column. */
export interface CellGrid {
  count: number;
  columns: number;
  cellWidth: number;
  cellHeight: number;
  gap: number;
  /** Around all cells. */
  padding: { x: number; y: number };
}

export const CellGrid = {
  /** How many cells of [cell] fit side by side into [width]. */
  columnsIn: (width: number, cell: number, gap: number, padding: number) =>
    Math.max(Math.floor((width - 2 * padding + gap) / (cell + gap)), 1),

  height({ count, columns, cellHeight, gap, padding }: CellGrid): number {
    const rows = Math.ceil(count / columns);
    return 2 * padding.y + Math.max(rows * (cellHeight + gap) - gap, 0);
  },

  frame({ columns, cellWidth, cellHeight, gap, padding }: CellGrid, index: number): Rect2D {
    return {
      x: padding.x + (index % columns) * (cellWidth + gap), y: padding.y + Math.floor(index / columns) * (cellHeight + gap),
      width: cellWidth, height: cellHeight,
    };
  },

  /** The cells from [top] to [bottom], and [more] rows on either side: the first, and the one after the last. */
  inView({ count, columns, cellHeight, gap, padding }: CellGrid, top: number, bottom: number, more = 0): Range {
    const pitch = cellHeight + gap;
    const first = Math.floor((top - padding.y) / pitch) - more;
    const last = Math.floor((bottom - padding.y) / pitch) + more;
    return [clamp(first * columns, [0, count]), clamp((last + 1) * columns, [0, count])];
  },

  /** The cells that [area] touches. */
  touching(grid: CellGrid, area: Rect2D): number[] {
    const [first, end] = CellGrid.inView(grid, area.y, area.y + area.height);
    return Array.from({ length: end - first }, (_, i) => first + i).filter((i) => {
      const { x, y, width, height } = CellGrid.frame(grid, i);
      return x < area.x + area.width && area.x < x + width && y < area.y + area.height && area.y < y + height;
    });
  },

  /** Where to scroll so that cell [index] is in view of a window [viewport] high at [offset]: no further than needed. */
  offsetShowing(grid: CellGrid, index: number, offset: number, viewport: number): number {
    const { y, height } = CellGrid.frame(grid, index);
    if (y - grid.gap < offset) return Math.max(y - grid.padding.y, 0);
    return Math.max(offset, y + height + grid.padding.y - viewport);
  },
};
