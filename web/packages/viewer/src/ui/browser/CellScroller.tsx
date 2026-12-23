import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Point2D, Rect2D } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { dropsInto } from '../FileDrops.tsx';
import { useObserved } from '../Observable.ts';
import { forwardMenu, useMenu } from '../theme/Menu.tsx';
import type { GridEntry } from './BrowserModel.ts';
import { CellGrid } from './layout.ts';
import { spokenEntry } from './describe.ts';
import { emptyMenu } from './menus.ts';

/** Pointer within this many pixels of the top or bottom edge scrolls during a marquee. */
const EDGE = 40;
/** Pixels per tick at the very edge. */
const MAX_SPEED = 22;
const TICK_MS = 1000 / 30;
/** A press that goes this far takes the photo along, and isn't a click any more. */
const DRAG_START = 6;

interface Marquee {
  start: Point2D;
  /** In the scrolled content, as everything here; moves with it. */
  pointer: Point2D;
  base: ReadonlySet<string>;
  keys: { toggle: boolean; shift: boolean };
  moved: boolean;
  timer: ReturnType<typeof setInterval>;
}

/** Rows kept on either side of those in view, so that scrolling doesn't show gaps. */
const SPARE_ROWS = 2;

/**
 * The scrolling part of the grid and the list: only the cells in view exist. Pressing on empty space and dragging selects with
 * a rectangle; a finger scrolls.
 */
export function CellScroller({ label, grid: gridFor, cell }: {
  label: string;
  /** Where the cells are in a scroller [width] wide. */
  grid: (width: number, count: number) => CellGrid;
  cell: (entry: GridEntry, isSelected: boolean) => ReactNode;
}) {
  const { app, scale, columns } = useApp();
  const browser = useObserved(app.browser);
  const culling = useObserved(app.culling);
  const ids = useId();
  const element = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, width: 0, height: 0 });
  const [drawn, setDrawn] = useState<Rect2D | null>(null);
  const marquee = useRef<Marquee | null>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const openMenu = useMenu();
  const { items } = browser;
  const grid = gridFor(view.width, items.length);

  const measure = () => {
    const { scrollTop: top, clientWidth: width, clientHeight: height } = element.current!;
    setView((old) => (old.top === top && old.width === width && old.height === height ? old : { top, width, height }));
  };
  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => clearInterval(marquee.current?.timer), []);

  // To the anchor when something else moved it (keys, a new folder, a photo that went).
  const isMeasured = view.height > 0;
  useLayoutEffect(() => {
    const at = browser.anchorIndex;
    if (!isMeasured || at === null) return;
    element.current!.scrollTop = CellGrid.offsetShowing(grid, at, element.current!.scrollTop, view.height);
    measure();
    // Where the keys go already, so that a screen reader follows them.
    if (document.activeElement === document.body) element.current!.focus({ preventScroll: true });
  }, [browser.scrollRequest, isMeasured]);
  useLayoutEffect(() => {
    columns.current = grid.columns;
  }, [columns, grid.columns]);

  const pointIn = (e: PointerEvent): Point2D => {
    const box = element.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale + element.current!.scrollTop };
  };
  const update = (m: Marquee) => {
    const area = {
      x: Math.min(m.start.x, m.pointer.x), y: Math.min(m.start.y, m.pointer.y),
      width: Math.abs(m.pointer.x - m.start.x), height: Math.abs(m.pointer.y - m.start.y),
    };
    setDrawn(area);
    browser.marqueeSelect(m.base, CellGrid.touching(latest.current, area).map((i) => browser.items[i].id), m.keys);
  };
  const latest = useRef(grid);
  latest.current = grid;

  /** Scrolls while the pointer rests near an edge: no events come then. */
  const tick = () => {
    const m = marquee.current;
    const scroller = element.current;
    if (!m?.moved || !scroller) return;
    const y = m.pointer.y - scroller.scrollTop;
    const beyond = y < EDGE ? y - EDGE : Math.max(0, y - (scroller.clientHeight - EDGE));
    if (beyond === 0) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += Math.sign(beyond) * MAX_SPEED * Math.min(Math.abs(beyond) / EDGE, 2);
    if (scroller.scrollTop === before) return;
    m.pointer = { x: m.pointer.x, y: m.pointer.y + scroller.scrollTop - before };
    update(m);
  };
  const end = () => {
    const m = marquee.current;
    if (!m) return;
    clearInterval(m.timer);
    marquee.current = null;
    setDrawn(null);
    // A click on empty space.
    if (!m.moved && !m.keys.toggle && !m.keys.shift) browser.clearSelection();
  };

  const [first, last] = CellGrid.inView(grid, view.top, view.top + view.height, SPARE_ROWS);
  const { anchorIndex } = browser;
  const current = anchorIndex !== null && anchorIndex >= first && anchorIndex < last ? `${ids}${anchorIndex}` : undefined;
  return (
    <div
      ref={element} className="rbv-scroller rbv-fill" tabIndex={0} role="listbox" aria-multiselectable aria-label={label}
      aria-activedescendant={current} onScroll={measure}
      // Shift+F10 and the menu key: the menu of the photo the keys are on.
      onContextMenu={(e) => e.target === e.currentTarget && forwardMenu(e, current ? document.getElementById(current)?.firstElementChild : null)}
    >
      <div
        className="rbv-canvas" style={{ height: CellGrid.height(grid) }}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget || e.button !== 0 || e.pointerType === 'touch') return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const start = pointIn(e);
          marquee.current = {
            start, pointer: start, base: browser.selection, keys: { toggle: e.ctrlKey || e.metaKey, shift: e.shiftKey }, moved: false,
            timer: setInterval(tick, TICK_MS),
          };
        }}
        onPointerMove={(e) => {
          const m = marquee.current;
          if (!m) return;
          m.pointer = pointIn(e);
          if (!m.moved && Math.hypot(m.pointer.x - m.start.x, m.pointer.y - m.start.y) < 3) return;
          m.moved = true;
          update(m);
        }}
        onContextMenu={(e) => e.target === e.currentTarget && openMenu(e, emptyMenu(app))}
        onPointerUp={end}
        onLostPointerCapture={end}
      >
        {isMeasured && items.slice(first, last).map((entry, i) => {
          const { x, y, width, height } = CellGrid.frame(grid, first + i);
          const isSelected = browser.selection.has(entry.id);
          return (
            <div
              key={entry.id} id={`${ids}${first + i}`} className="rbv-cell" role="option" aria-selected={isSelected}
              aria-label={spokenEntry(entry, app.hosts.files.paths.name(entry.path), culling.rating(entry.id))} aria-setsize={items.length} aria-posinset={first + i + 1}
              style={{ width, height, transform: `translate(${x}px, ${y}px)` }}
              onClick={(e) => browser.click(entry.id, { toggle: e.ctrlKey || e.metaKey, shift: e.shiftKey })}
              onDoubleClick={() => app.activate(entry.id)}
              onPointerDown={(e) => (pressed.current = e.button === 0 && e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null)}
              onPointerMove={(e) => {
                const from = pressed.current;
                if (!from || (e.buttons & 1) === 0 || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return;
                pressed.current = null;
                app.actions.drag(entry);
              }}
              {...(entry.kind === 'photo' ? undefined : dropsInto(entry.path))}
            >
              {cell(entry, isSelected)}
            </div>
          );
        })}
        {drawn && <div className="rbv-marquee" style={{ left: drawn.x, top: drawn.y, width: drawn.width, height: drawn.height }} />}
      </div>
    </div>
  );
}
