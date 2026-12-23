import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { page as browserPage } from 'vitest/browser';
import { MenuHost, useMenu } from '../../src/ui/index.ts';

test('a page of an app has the menus too, over its whole window', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await browserPage.viewport(1000, 600);
  const page = document.createElement('div');
  page.style.cssText = 'position: fixed; left: 100px; top: 50px; width: 300px; height: 200px; overflow: hidden';
  document.body.append(page);
  const remove = vi.fn();
  const Row = () => {
    const openMenu = useMenu();
    return <p onContextMenu={(e) => openMenu(e, [{ label: 'Retry', run: () => {} }, null, { label: 'Remove', run: remove }])}>a.raf</p>;
  };
  const root = createRoot(page);
  await act(async () => root.render(<MenuHost overPage><Row /></MenuHost>));
  // Nothing of the page is covered.
  expect(document.elementFromPoint(120, 80)?.closest('.rbv-menus')).toBeFalsy();

  await act(async () => void page.querySelector('p')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 380, clientY: 80 })));
  const menu = page.querySelector<HTMLElement>('.rbv-menu')!;
  // Wider than the room left in the page's part.
  expect(menu.getBoundingClientRect().left).toBeCloseTo(380, 0);
  expect(getComputedStyle(menu).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  await act(async () => [...menu.querySelectorAll('button')].find((b) => b.textContent === 'Remove')!.click());
  expect(remove).toHaveBeenCalledOnce();
  expect(page.querySelector('.rbv-menu')).toBeNull();
  await act(async () => root.unmount());
  page.remove();
});
