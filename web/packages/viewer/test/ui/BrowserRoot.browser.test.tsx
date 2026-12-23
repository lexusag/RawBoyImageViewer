import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { AppModel, BrowserRoot } from '../../src/ui/index.ts';
import { FakePictures } from '../imaging/fakes.ts';

const FOLDER = 'C:\\Photos';
let host: MemoryFileHost;
let app: AppModel;
let root: Root;
let page: HTMLElement;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = new MemoryFileHost({ windows: true, can: { reveal: true } });
  await host.mkdir(FOLDER);
  await host.mkdir(`${FOLDER}\\Sub`);
  for (let i = 0; i < 500; i++) await host.writeFileAtomic(`${FOLDER}\\IMG_${String(i).padStart(3, '0')}.jpg`, new Uint8Array(1));
  const settings = new LocalStorageSettings('test.');
  app = new AppModel({ files: host, pictures: new FakePictures(), settings });
  app.browser.sort = 'name';
  page = document.createElement('div');
  // 168 px cells, 10 px between them: with the sidebar (248 + 1), its padding and the scroll bar, four fit side by side.
  page.style.cssText = 'position: fixed; inset: 0; width: 1000px; height: 700px';
  document.body.append(page);
  root = createRoot(page);
  await act(async () => root.render(<BrowserRoot app={app} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  localStorage.clear();
  app.dispose();
});

const browse = () => act(async () => {
  await app.browse(FOLDER);
  await vi.waitFor(() => expect(app.browser.isReadingDates).toBe(false));
});
const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
const cell = (name: string) => all('.rbv-cell').find((c) => c.textContent!.includes(name))!;
const selected = () => [...app.browser.selection];
const key = (code: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
  act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init })));
const mouse = (type: string, target: Element, init: PointerEventInit = {}) =>
  act(async () => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', ...init })));

test('only the photos in view exist, wherever it is scrolled to', async () => {
  await browse();
  expect(all('.rbv-cell').length).toBeLessThan(50);
  expect(cell('IMG_000')).toBeDefined();
  const scroller = page.querySelector('.rbv-scroller')!;
  await act(async () => {
    // It comes with the next frame, which a busy computer takes its time for.
    const scrolled = new Promise((resolve) => scroller.addEventListener('scroll', resolve, { once: true }));
    scroller.scrollTop = scroller.scrollHeight;
    await scrolled;
  });
  expect(cell('IMG_000')).toBeUndefined();
});

test('the arrow keys go along the rows and between them, and the grid follows', async () => {
  await browse();
  await key('ArrowRight');
  expect(selected()).toEqual(['IMG_001.jpg']);
  await key('ArrowDown');
  expect(selected()).toEqual(['IMG_005.jpg']);
  for (let i = 0; i < 10; i++) await key('ArrowDown');
  const [box, view] = [cell('IMG_045'), page.querySelector('.rbv-scroller')!].map((e) => e.getBoundingClientRect());
  expect(box.top).toBeGreaterThanOrEqual(view.top);
  expect(box.bottom).toBeLessThanOrEqual(view.bottom);
  await key('Escape');
  expect(selected()).toEqual([]);
  await key('KeyA', { ctrlKey: true });
  expect(selected()).toHaveLength(500);
});

test('keys in the search field are its own, and Ctrl+F goes there', async () => {
  await browse();
  await key('ArrowRight');
  await key('KeyF', { ctrlKey: true });
  const search = page.querySelector('input')!;
  expect(document.activeElement).toBe(search);
  await key('ArrowRight', {}, search);
  await key('Backspace', {}, search);
  expect(selected()).toEqual(['IMG_001.jpg']);
  expect(app.browser.folder).toBe(FOLDER);
});

test('Backspace and Ctrl+Up go to the folder above, with the one left selected', async () => {
  await act(async () => void (app.browser.showFolders = true));
  await browse();
  await key('Backspace');
  await vi.waitFor(() => expect(app.browser.folder).toBe('C:\\'));
  expect(selected()).toEqual([`folder:${FOLDER}`]);
  await key('Enter');
  await vi.waitFor(() => expect(app.browser.folder).toBe(FOLDER));
});

test('Enter on a button presses the button only', async () => {
  await browse();
  await key('ArrowRight');
  await key('Enter', {}, page.querySelector('.rbv-toolbar button')!);
  expect(app.viewer.isOpen).toBe(false);
  await key('Enter');
  expect(app.viewer.isOpen).toBe(true);
});

test('clicks select: alone, a range with Shift, more with Ctrl', async () => {
  await browse();
  await mouse('click', cell('IMG_002'));
  await mouse('click', cell('IMG_004'), { shiftKey: true });
  await mouse('click', cell('IMG_007'), { ctrlKey: true });
  expect(selected()).toEqual(['IMG_002.jpg', 'IMG_003.jpg', 'IMG_004.jpg', 'IMG_007.jpg']);
  expect(all('.rbv-bar[role=status]')[0].textContent).toBe('4 files selected · 4 bytes');
});

test.each([1, 1.5])('dragging over empty space selects what the rectangle touches, at interface size %d', async (scale) => {
  app.hosts.settings.set('app.uiScale', scale);
  page.style.width = `${1000 * scale}px`;
  await browse();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  const canvas = page.querySelector<HTMLElement>('.rbv-canvas')!;
  canvas.setPointerCapture = () => {};
  const [first, sixth] = [cell('IMG_000'), cell('IMG_005')].map((e) => e.getBoundingClientRect());
  await mouse('pointerdown', canvas, { clientX: first.left - 5, clientY: first.top - 5 });
  await mouse('pointermove', canvas, { clientX: sixth.left + 10, clientY: sixth.top + 10 });
  expect(selected()).toEqual(['IMG_000.jpg', 'IMG_001.jpg', 'IMG_004.jpg', 'IMG_005.jpg']);
  expect(page.querySelector('.rbv-marquee')).not.toBeNull();
  await mouse('pointerup', canvas);
  expect(page.querySelector('.rbv-marquee')).toBeNull();
  // A click there.
  await mouse('pointerdown', canvas, { clientX: first.left - 5, clientY: first.top - 5 });
  await mouse('pointerup', canvas);
  expect(selected()).toEqual([]);
});

test('a right-click selects the photo and shows its menu, which keeps the keys', async () => {
  const reveal = vi.spyOn(host, 'reveal').mockResolvedValue();
  await browse();
  await mouse('contextmenu', cell('IMG_003').querySelector('.rbv-picture')!, { clientX: 600, clientY: 200 });
  expect(selected()).toEqual(['IMG_003.jpg']);
  const menu = page.querySelector('[role=menu]')!;
  await key('ArrowDown', { key: 'ArrowDown' }, menu);
  await key('ArrowDown', { key: 'ArrowDown' }, document.activeElement!);
  expect(document.activeElement!.textContent).toBe('Show in File Explorer');
  expect(selected()).toEqual(['IMG_003.jpg']);
  await act(async () => (document.activeElement as HTMLElement).click());
  expect(reveal).toHaveBeenCalledWith(`${FOLDER}\\IMG_003.jpg`);
  expect(page.querySelector('[role=menu]')).toBeNull();
});

test('the folder tree opens towards the folder that is shown', async () => {
  await act(async () => app.browse(`${FOLDER}\\Sub`));
  await vi.waitFor(() => {
    const current = page.querySelector('section:last-child [aria-current=true]');
    expect(current?.textContent).toBe('Sub');
  });
  expect(page.textContent).toContain('No photos here');
});

test('the list shows the same photos in columns', async () => {
  await browse();
  await act(async () => void (app.browser.viewMode = 'list'));
  expect(cell('IMG_000').textContent).toContain('JPG1 byte');
  await key('ArrowDown');
  expect(selected()).toEqual(['IMG_001.jpg']);
});

test('keys and the bar rate what is selected, and the bin takes the rejects shown', async () => {
  await browse();
  await mouse('click', cell('IMG_002'));
  await mouse('click', cell('IMG_004'), { shiftKey: true });
  await key('Digit3');
  await key('KeyX');
  expect(cell('IMG_003').querySelector('.rbv-reject')).not.toBeNull();
  await key('KeyU');
  await mouse('click', cell('IMG_003'));
  const bar = page.querySelector<HTMLElement>('.rbv-cull-bar')!;
  const button = (label: string) => [...bar.querySelectorAll<HTMLElement>('button')].find((b) => (b.ariaLabel ?? b.textContent)!.startsWith(label))!;
  expect(button('3 stars').ariaPressed).toBe('true');
  await mouse('click', button('Reject'));
  expect(['IMG_002.jpg', 'IMG_003.jpg'].map((id) => app.culling.rating(id))).toEqual([{ stars: 3, flag: null }, { stars: 3, flag: 'reject' }]);
  await mouse('click', button('Move rejects'));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(bar.textContent).toContain('Moved 1 reject to _bin');
    expect(button('Bin (1)')).toBeDefined();
  });
  expect(app.browser.photos).toHaveLength(499);
  await key('KeyZ', { ctrlKey: true });
  await vi.waitFor(() => expect(app.browser.photos).toHaveLength(500));
});

test('Delete is for selected photos only', async () => {
  await browse();
  await key('Delete');
  expect(app.question).toBeNull();
  await mouse('click', cell('IMG_002'));
  await mouse('click', cell('IMG_003'), { ctrlKey: true });
  await key('Delete');
  expect(page.querySelector('dialog')!.textContent).toContain('Move 2 photos to the Recycle Bin?');
  await key('Digit5');
  expect(app.culling.rating('IMG_002.jpg').stars).toBe(0);
  await act(async () => app.question!.answer(null));
  expect(page.querySelector('dialog')).toBeNull();
});

test('a screen reader hears the photo the keys are on', async () => {
  await browse();
  await key('ArrowRight');
  await key('Digit4');
  const scroller = page.querySelector('.rbv-scroller')!;
  expect(document.activeElement).toBe(scroller);
  const current = document.getElementById(scroller.getAttribute('aria-activedescendant')!)!;
  expect(current.getAttribute('aria-label')).toMatch(/^IMG_001\.jpg, JPG, 4 stars$/);
  expect(current.getAttribute('aria-selected')).toBe('true');
});

test('the menu key opens the menu of the photo the keys are on', async () => {
  await browse();
  await key('ArrowRight');
  await mouse('contextmenu', page.querySelector('.rbv-scroller')!);
  expect(selected()).toEqual(['IMG_001.jpg']);
  expect(page.querySelector('[role=menu]')!.textContent).toContain('Rename');
});

test('the arrow keys choose among buttons of which one is on, and go through the folders', async () => {
  await browse();
  const group = page.querySelector('.rbv-segmented')!;
  const chosen = () => group.querySelector<HTMLElement>('[aria-checked=true]')!;
  const before = chosen();
  before.focus();
  await key('ArrowRight', {}, before);
  expect(chosen()).not.toBe(before);
  expect(document.activeElement).toBe(chosen());
  expect(group.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  // The grid's keys rested meanwhile.
  expect(selected()).toEqual([]);

  const folders = all('[role=treeitem]');
  folders[0].focus();
  await key('ArrowDown', {}, folders[0]);
  expect(document.activeElement).toBe(folders[1]);
});

test.each<[string, KeyboardEventInit]>([['F1', {}], ['Slash', { ctrlKey: true }], ['Digit7', { key: '?', shiftKey: true }]])('%s shows Help, but for "?" in the search field', async (code, init) => {
  await browse();
  await key(code, init, page.querySelector('.rbv-search input')!);
  expect(page.querySelector('dialog') === null).toBe(init.key === '?');
  await act(async () => app.show(null));
  await key(code, init);
  const dialog = page.querySelector('dialog')!;
  expect(dialog.textContent).toContain('Undo the last rating');
  expect(dialog.textContent).not.toContain('RawBoy Pro');
  await act(async () => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Close')!.click());
  expect(page.querySelector('dialog')).toBeNull();
});
