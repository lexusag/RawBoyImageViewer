import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

/** A line of a right-click menu; null is a dividing line. */
export type MenuItem = { label: string; run: () => void } | null;

const MenuContext = createContext<(event: MouseEvent, items: MenuItem[]) => void>(() => {});

/** Opens a menu at the pointer: `onContextMenu={(e) => openMenu(e, items)}`. */
export const useMenu = () => useContext(MenuContext);

/** Shows the menus its children open. [scale] is the interface size, for the pointer is in the page's pixels. */
export function MenuHost({ scale, children }: { scale: number; children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const open = (event: MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    const box = area.current!.getBoundingClientRect();
    setMenu({ x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale, items });
  };
  return (
    <MenuContext value={open}>
      {children}
      <div ref={area} className="rbv-menus">
        {menu && <Menu key={`${menu.x},${menu.y}`} {...menu} onClose={() => setMenu(null)} />}
      </div>
    </MenuContext>
  );
}

function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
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
        else if (e.key === 'Escape' || e.key === 'Tab') onClose();
        else return;
        e.preventDefault();
      }}
    >
      {items.map((item, i) => (item === null ? <hr key={i} /> : (
        <button
          key={i} type="button" role="menuitem" tabIndex={-1}
          onClick={() => {
            onClose();
            item.run();
          }}
        >{item.label}</button>
      )))}
    </div>
  );
}
