import { useEffect, useState, type RefObject } from 'react';
import type { FileDrag } from '../host/ShellHost.ts';
import { useApp } from './AppContext.ts';

/** Within this many pixels of the top or bottom of a list, it scrolls under what is dragged. */
const EDGE = 36;
const SCROLL_STEP = 12;

/** Goes on what files can be dropped on: the attribute says which folder, or that it is Favourites. */
export const dropsInto = (path: string) => ({ 'data-rbv-folder': path });
export const dropsOnFavourites = { 'data-rbv-favourites': '' };

interface Target {
  readonly element: HTMLElement;
  /** Null: the open folder. */
  readonly folder: string | null;
  readonly isFavourites: boolean;
}

/** What is at [x], [y] of the page. */
function targetAt(root: HTMLElement, { x, y }: { x: number; y: number }): Target | null {
  const at = document.elementFromPoint(x, y);
  if (!at || !root.contains(at)) return null;
  const element = at.closest<HTMLElement>('[data-rbv-folder], [data-rbv-favourites]');
  const main = root.querySelector<HTMLElement>('[data-rbv-photos]');
  if (element) return { element, folder: element.dataset.rbvFolder ?? null, isFavourites: element.dataset.rbvFavourites !== undefined };
  return main ? { element: main, folder: null, isFavourites: false } : null;
}

function scrollAt({ x, y }: { x: number; y: number }): void {
  const scroller = document.elementFromPoint(x, y)?.closest('.rbv-scroller, .rbv-sidebar-list');
  if (!scroller) return;
  const { top, bottom } = scroller.getBoundingClientRect();
  if (y < top + EDGE) scroller.scrollTop -= SCROLL_STEP;
  else if (y > bottom - EDGE) scroller.scrollTop += SCROLL_STEP;
}

/** Takes files dragged into the browser, from it or from other programs, and shows where they would go. */
export function FileDrops({ root, isActive }: { root: RefObject<HTMLElement | null>; isActive: boolean }) {
  const { app, scale } = useApp();
  const [shown, setShown] = useState<{ box: DOMRect; text: string } | null>(null);

  useEffect(() => {
    const { shell, files } = app.hosts;
    if (!isActive || !shell?.can.dragFiles) return;
    const { actions } = app;
    const onDrag = (drag: FileDrag) => {
      const target = drag.kind === 'leave' ? null : targetAt(root.current!, drag);
      if (drag.kind === 'drop') {
        if (target?.isFavourites) void actions.dropOnFavourites(drag.paths);
        else void actions.drop(drag.paths, target?.folder ?? null, drag.copies);
      }
      if (drag.kind !== 'over' || !target) return setShown(null);
      scrollAt(drag);
      const box = target.element.getBoundingClientRect();
      if (target.isFavourites) return setShown({ box, text: 'Add to Favourites' });
      const how = actions.dropEffect(drag.paths, target.folder, drag.copies);
      const folder = target.folder ?? app.browser.folder;
      setShown(how === null || folder === null ? null : { box, text: `${how === 'copy' ? 'Copy' : 'Move'} to ${files.paths.name(folder) || folder}` });
    };
    const unsubscribe = shell.onFileDrag(onDrag);
    return () => {
      unsubscribe();
      setShown(null);
    };
  }, [app, isActive, root]);

  if (!shown) return null;
  const origin = root.current!.getBoundingClientRect();
  const { box, text } = shown;
  return (
    <div
      className="rbv-drop" role="status"
      style={{ left: (box.left - origin.left) / scale, top: (box.top - origin.top) / scale, width: box.width / scale, height: box.height / scale }}
    ><span>{text}</span></div>
  );
}
