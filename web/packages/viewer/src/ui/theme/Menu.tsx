import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { Icon } from './Icon.tsx';
import { installStyles } from './styles.ts';

/** A line of a right-click menu, which does something or shows [more] lines in a menu beside it; null is a dividing line. */
export type MenuItem =
  | { readonly label: string; readonly title?: string; readonly run: () => void }
  | { readonly label: string; readonly more: () => readonly MenuItem[] | Promise<readonly MenuItem[]> }
  | null;

const MenuContext = createContext<(event: MouseEvent, items: readonly MenuItem[]) => void>(() => {});

/** Opens a menu at the pointer: `onContextMenu={(e) => openMenu(e, items)}`. */
export const useMenu = () => useContext(MenuContext);

/** The menu key opens its menu at what has the focus: opens the one of [target] instead, in its middle. */
export function forwardMenu(event: MouseEvent, target: Element | null | undefined): void {
  if (!target) return;
  event.preventDefault();
  const { x, y, width, height } = target.getBoundingClientRect();
  target.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2 }));
}

/**
 * Shows the menus its children open. [scale] is the interface size, for the pointer is in the page's pixels. [overPage]: for a
 * part of an app's page that isn't one of the Viewer's screens; the menus then lie over the whole window.
 */
export function MenuHost({ scale = 1, overPage = false, children }: { scale?: number; overPage?: boolean; children: ReactNode }) {
  useLayoutEffect(installStyles, []);
  const [menu, setMenu] = useState<{ id: number; x: number; y: number; items: readonly MenuItem[] } | null>(null);
  const lastId = useRef(0);
  const area = useRef<HTMLDivElement>(null);
  const open = (event: MouseEvent, items: readonly MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    const box = area.current!.getBoundingClientRect();
    setMenu({ x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale, items, id: ++lastId.current });
  };
  return (
    <MenuContext value={open}>
      {children}
      <div ref={area} className={overPage ? 'rbv-root rbv-menus' : 'rbv-menus'}>
        {menu && <Menu key={menu.id} {...menu} onClose={() => setMenu(null)} />}
      </div>
    </MenuContext>
  );
}

/** How long the pointer rests on a line before the menu beside it changes: it may be on its way there across other lines. */
const HOVER_DELAY = 250;
/** How far a menu lies over the one it belongs to. */
const OVERLAP = 4;

interface Place {
  readonly left: number;
  readonly top: number;
}

const within = (at: number, room: number) => Math.max(0, Math.min(at, room));

function Menu({ x, y, items, onClose }: { x: number; y: number; items: readonly MenuItem[]; onClose: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place>({ left: x, top: y });
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const menu = element.current!;
    const { clientWidth, clientHeight } = menu.parentElement!;
    setPlace({ left: within(x, clientWidth - menu.offsetWidth), top: within(y, clientHeight - menu.offsetHeight) });
    const before = document.activeElement;
    menu.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, [x, y]);

  useEffect(() => {
    const outside = (e: Event) => {
      // Another element losing the focus is told here too.
      if (e.type === 'blur' && e.target !== window) return;
      if (!(e.target instanceof Node && element.current?.contains(e.target))) close.current();
    };
    const events = ['pointerdown', 'wheel', 'blur'];
    for (const event of events) window.addEventListener(event, outside, true);
    return () => events.forEach((event) => window.removeEventListener(event, outside, true));
  }, []);

  return <Lines menu={element} items={items} place={place} onClose={onClose} />;
}

/** The menu beside the line [at] of the one at [origin]: on the right, or on the left where there is no room. */
function SubMenu({ at, label, items, origin, takesFocus, onClose, onBack }: {
  at: HTMLElement; label: string; items: readonly MenuItem[]; origin: Place;
  /** Opened with a key: its first line is next. */
  takesFocus: boolean;
  onClose: () => void; onBack: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(origin);
  useLayoutEffect(() => {
    const menu = element.current!;
    const { clientWidth, clientHeight } = menu.closest('.rbv-menus')!;
    const right = origin.left + at.parentElement!.offsetWidth - OVERLAP;
    const isRoomy = right + menu.offsetWidth <= clientWidth;
    setPlace({
      left: isRoomy ? right : Math.max(0, origin.left - menu.offsetWidth + OVERLAP),
      // Its first line beside the one it belongs to.
      top: within(origin.top + at.offsetTop - menu.querySelector('button')!.offsetTop, clientHeight - menu.offsetHeight),
    });
  }, [at, items, origin]);
  useLayoutEffect(() => {
    if (takesFocus) element.current!.querySelector('button')!.focus();
  }, [takesFocus]);
  return <Lines menu={element} label={label} items={items} place={place} origin={origin} onClose={onClose} onBack={onBack} />;
}

/** A menu at [place], its keys, and the menu that is open beside one of its lines. */
function Lines({ menu, label, items, place, origin, onClose, onBack }: {
  menu: RefObject<HTMLDivElement | null>; label?: string; items: readonly MenuItem[]; place: Place;
  /** Where the menu is that this one is inside of. */
  origin?: Place;
  /** All menus close. */
  onClose: () => void;
  /** Only this one closes, where it belongs to another. */
  onBack?: () => void;
}) {
  const [beside, setBeside] = useState<{ index: number; at: HTMLElement; items: readonly MenuItem[]; takesFocus: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Counts what was asked for, as some menus have to be looked up first. */
  const asked = useRef(0);
  useEffect(() => () => {
    clearTimeout(timer.current);
    asked.current++;
  }, []);

  const put = (next: typeof beside) => {
    // The keys stay with this menu when the one that had them goes.
    if (next?.index !== beside?.index && menu.current!.querySelector('.rbv-menu')?.contains(document.activeElement)) menu.current!.focus();
    setBeside(next);
  };
  /** Shows the menu of line [index]; of a line without one, none. */
  const show = async (index: number, at: HTMLElement, takesFocus = false) => {
    clearTimeout(timer.current);
    const id = ++asked.current;
    const item = items[index];
    if (!item || !('more' in item)) return put(null);
    if (beside?.index === index) return put({ ...beside, takesFocus });
    const more = await item.more();
    // Closed, or another one asked for, while they were looked for.
    if (asked.current === id) put(more.length > 0 ? { index, at, items: more, takesFocus } : null);
  };
  const onPointerEnter = (e: PointerEvent<HTMLElement>, index: number) => {
    if (e.pointerType === 'touch') return;
    const at = e.currentTarget;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void show(index, at), HOVER_DELAY);
  };
  const step = (by: number) => {
    const buttons = [...menu.current!.querySelectorAll<HTMLElement>(':scope > button')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 && by < 0 ? buttons.length - 1 : (at + by + buttons.length) % buttons.length;
    buttons[next].focus();
    clearTimeout(timer.current);
    asked.current++;
    setBeside(null);
  };
  return (
    <div
      ref={menu} className="rbv-menu" role="menu" aria-label={label} tabIndex={-1}
      // From inside the other menu's border.
      style={origin ? { left: place.left - origin.left - 1, top: place.top - origin.top - 1 } : { ...place }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation(); // every key is the menu's while it is open
        if (e.key === 'ArrowDown') step(1);
        else if (e.key === 'ArrowUp') step(-1);
        else if (e.key === 'ArrowRight' && e.target instanceof HTMLElement && e.target.hasAttribute('aria-haspopup')) e.target.click();
        else if (e.key === 'ArrowLeft' && onBack) onBack();
        else if (e.key === 'Escape') (onBack ?? onClose)();
        else if (e.key === 'Tab') onClose();
        else return;
        e.preventDefault();
      }}
    >
      {items.map((item, i) => (item === null ? <hr key={i} /> : (
        <button
          key={i} type="button" role="menuitem" tabIndex={-1} title={'run' in item ? item.title : undefined}
          aria-haspopup={'more' in item ? 'menu' : undefined} aria-expanded={'more' in item ? beside?.index === i : undefined}
          onPointerEnter={(e) => onPointerEnter(e, i)}
          onClick={(e) => {
            // A key's click has no detail.
            if ('more' in item) return void show(i, e.currentTarget, e.detail === 0);
            onClose();
            item.run();
          }}
        >{item.label}{'more' in item && <Icon name="chevron" size={11} />}</button>
      )))}
      {beside && (
        // Arriving in it keeps it open, whatever was passed on the way.
        <div onPointerEnter={() => clearTimeout(timer.current)}>
          <SubMenu
            key={beside.index} {...beside} label={(items[beside.index] as { label: string }).label} origin={place} onClose={onClose}
            onBack={() => {
              beside.at.focus();
              setBeside(null);
            }}
          />
        </div>
      )}
    </div>
  );
}
