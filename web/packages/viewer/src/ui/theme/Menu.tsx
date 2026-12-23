import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';

/** A line of a right-click menu, which does something or shows [more] lines in the menu's place; null is a dividing line. */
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

/** Shows the menus its children open. [scale] is the interface size, for the pointer is in the page's pixels. */
export function MenuHost({ scale, children }: { scale: number; children: ReactNode }) {
  const [menu, setMenu] = useState<{ id: number; x: number; y: number; items: readonly MenuItem[] } | null>(null);
  const lastId = useRef(0);
  const area = useRef<HTMLDivElement>(null);
  const open = (event: MouseEvent, items: readonly MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    const box = area.current!.getBoundingClientRect();
    setMenu({ x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale, items, id: ++lastId.current });
  };
  const showMore = async (more: () => readonly MenuItem[] | Promise<readonly MenuItem[]>) => {
    const { id } = menu!;
    const items = await more();
    // Closed, or another one opened, while they were looked for.
    if (lastId.current === id) setMenu((now) => now && { ...now, items, id: ++lastId.current });
  };
  return (
    <MenuContext value={open}>
      {children}
      <div ref={area} className="rbv-menus">
        {menu && <Menu key={menu.id} {...menu} onMore={(more) => void showMore(more)} onClose={() => setMenu(null)} />}
      </div>
    </MenuContext>
  );
}

function Menu({ x, y, items, onMore, onClose }: {
  x: number; y: number; items: readonly MenuItem[]; onMore: (more: () => readonly MenuItem[] | Promise<readonly MenuItem[]>) => void;
  onClose: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x, top: y });
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const menu = element.current!;
    const { clientWidth, clientHeight } = menu.parentElement!;
    const within = (at: number, room: number) => Math.max(0, Math.min(at, room));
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

  const step = (by: number) => {
    const buttons = [...element.current!.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 && by < 0 ? buttons.length - 1 : (at + by + buttons.length) % buttons.length;
    buttons[next].focus();
  };
  return (
    <div
      ref={element} className="rbv-menu" role="menu" tabIndex={-1} style={place} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation(); // every key is the menu's while it is open
        if (e.key === 'ArrowDown') step(1);
        else if (e.key === 'ArrowUp') step(-1);
        else if (e.key === 'ArrowRight' && e.target instanceof Element && e.target.hasAttribute('aria-haspopup')) (e.target as HTMLElement).click();
        else if (e.key === 'Escape' || e.key === 'Tab') onClose();
        else return;
        e.preventDefault();
      }}
    >
      {items.map((item, i) => (item === null ? <hr key={i} /> : (
        <button
          key={i} type="button" role="menuitem" tabIndex={-1} title={'run' in item ? item.title : undefined}
          aria-haspopup={'more' in item ? 'menu' : undefined}
          onClick={() => {
            if ('more' in item) return onMore(item.more);
            onClose();
            item.run();
          }}
        >{item.label}{'more' in item && <Icon name="chevron" size={11} />}</button>
      )))}
    </div>
  );
}
