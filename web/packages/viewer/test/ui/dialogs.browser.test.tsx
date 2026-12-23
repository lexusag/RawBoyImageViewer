import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page as browserPage } from 'vitest/browser';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import { BrowserPictures } from '../../src/imaging/index.ts';
import { AppModel, BrowserRoot } from '../../src/ui/index.ts';
import { FakeShell } from './FakeShell.ts';

const FOLDER = 'C:\\P';
let files: MemoryFileHost;
let shell: FakeShell;
let app: AppModel;
let root: Root;
let page: HTMLElement;

beforeEach(async () => {
  await browserPage.viewport(1200, 800);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  files = new MemoryFileHost({ windows: true });
  await files.mkdir(`${FOLDER}\\Album`);
  const canvas = new OffscreenCanvas(60, 40);
  canvas.getContext('2d')!.fillRect(0, 0, 60, 40);
  const photo = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg' })).arrayBuffer());
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await files.writeFileAtomic(`${FOLDER}\\${name}`, photo);
  shell = new FakeShell();
  app = new AppModel({ files, pictures: new BrowserPictures(files), settings: new LocalStorageSettings('test.'), shell });
  app.browser.sort = 'name';
  app.browser.showFolders = true;
  page = document.createElement('div');
  page.style.cssText = 'position: fixed; inset: 0; width: 1200px; height: 800px';
  document.body.append(page);
  root = createRoot(page);
  await act(async () => {
    root.render(<BrowserRoot app={app} />);
    await app.browse(FOLDER);
    await vi.waitFor(() => expect(app.browser.isReadingDates).toBe(false));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  localStorage.clear();
  app.dispose();
});

const settle = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const key = async (code: string, init: KeyboardEventInit = {}) => {
  const target = document.activeElement ?? document.body;
  await act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init })));
  await settle();
};
const until = (check: () => unknown) => act(() => vi.waitFor(check, { timeout: 5000 }) as Promise<void>);
const dialog = () => page.querySelector('dialog');
const labelled = <E extends HTMLElement>(label: string) => dialog()!.querySelector<E>(`[aria-label="${label}"]:not([role=group])`)!;
const button = (label: string) => [...page.querySelectorAll('button')].find((b) => b.textContent === label)!;
const press = (label: string) => act(async () => button(label).click());
const type = async (label: string, value: string) => {
  const field = labelled<HTMLInputElement | HTMLSelectElement>(label);
  const own = field instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(own.prototype, 'value')!.set!.call(field, value);
  await act(async () => void field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })));
};
const names = async (folder = FOLDER) => (await files.listFolder(folder)).map((e) => e.name).sort();
const select = (...ids: string[]) => act(async () => app.browser.selectAmong(ids));

test('exports with what was chosen, shows how it went, and offers the same next time', async () => {
  await select('a.jpg', 'b.jpg');
  await key('KeyE', { ctrlKey: true, shiftKey: true });
  expect(dialog()!.textContent).toContain('Export 2 photos');
  await type('Long edge', 'custom');
  await type('Pixels', '10');
  expect(button('Export').disabled).toBe(true);
  await type('Pixels', '640');
  await type('Add to name', '_web');
  await type('Save to', 'sub:Album');
  // Enter in a field exports; the browser's keys rest.
  labelled('Add to name').focus();
  await key('Enter');
  expect(dialog()).toBeNull();
  await until(() => expect(page.textContent).toContain('Exported 2 photos to Album'));
  expect(await names(`${FOLDER}\\Album`)).toEqual(['a_web.jpg', 'b_web.jpg']);
  expect(shell.progress.at(-1)).toBeNull();
  await key('KeyE', { ctrlKey: true, shiftKey: true });
  expect([labelled<HTMLInputElement>('Pixels').value, labelled<HTMLSelectElement>('Save to').value]).toEqual(['640', 'sub:Album']);
  await press('Cancel');
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Close"]')!.click());
  expect(page.textContent).not.toContain('Exported');
});

test('replacing the photos themselves is asked again', async () => {
  await select('a.jpg');
  await key('KeyE', { ctrlKey: true, shiftKey: true });
  await act(async () => [...page.querySelectorAll('label')].find((l) => l.textContent!.includes('in the photos’ folder'))!.click());
  await press('Export');
  expect(app.question?.title).toBe('Replace the original files?');
  await act(async () => app.question!.answer(null));
  expect(dialog()!.textContent).toContain('Export a.jpg');
  await press('Export');
  await press('Export and Replace');
  await until(() => expect(page.textContent).toContain('Exported 1 photo'));
  expect(await names()).toEqual(['Album', 'a.jpg', 'b.jpg', 'c.jpg']);
});

test('presets are kept, taken and deleted', async () => {
  await select('a.jpg');
  await key('KeyE', { ctrlKey: true, shiftKey: true });
  await type('Long edge', '1080');
  await press('Save as preset…');
  await type('Preset name', 'Small');
  await key('Enter');
  expect(labelled<HTMLSelectElement>('Preset').value).toBe('Small');
  await type('Long edge', 'null');
  expect(labelled<HTMLSelectElement>('Preset').value).toBe('');
  await type('Preset', 'Small');
  expect(labelled<HTMLSelectElement>('Long edge').value).toBe('1080');
  await press('Delete preset');
  expect([...labelled<HTMLSelectElement>('Preset').options].map((o) => o.text)).toEqual(['None']);
});

test('renames one photo by typing, and several by a template with their new names shown', async () => {
  await select('a.jpg');
  await key('F2');
  const field = labelled<HTMLInputElement>('Name');
  expect([field.value, document.activeElement === field]).toEqual(['a', true]);
  await type('Name', 'b');
  expect(button('Rename').disabled).toBe(true);
  expect(dialog()!.textContent).toContain('can’t be renamed');
  await type('Name', 'z');
  await key('Enter');
  await until(async () => expect(await names()).toEqual(['Album', 'b.jpg', 'c.jpg', 'z.jpg']));

  await select('b.jpg', 'c.jpg');
  await key('F2');
  await type('Name', 'Trip_##');
  await until(() => expect(button('Rename').disabled).toBe(false));
  expect([...dialog()!.querySelectorAll('li b')].map((b) => b.textContent)).toEqual(['Trip_01.jpg', 'Trip_02.jpg']);
  await press('Rename');
  await until(async () => expect(await names()).toEqual(['Album', 'Trip_01.jpg', 'Trip_02.jpg', 'z.jpg']));
});

test('makes a collage and saves it in its own folder', async () => {
  await select('a.jpg', 'b.jpg');
  await key('KeyK', { ctrlKey: true, shiftKey: true });
  await until(() => expect(button('Save JPEG').disabled).toBe(false));
  expect(dialog()!.textContent).toContain('Collage of 2 photos');
  const canvas = labelled<HTMLCanvasElement>('Collage');
  const box = canvas.getBoundingClientRect();
  const pointer = (event: string, x: number, y: number, init: PointerEventInit = {}) => act(async () => {
    canvas.dispatchEvent(new PointerEvent(event, { bubbles: true, pointerId: 1, buttons: 1, clientX: box.left + x, clientY: box.top + y, ...init }));
  });
  // No real pointer to capture.
  Element.prototype.setPointerCapture = () => {};
  await pointer('pointerdown', 40, 40);
  expect(dialog()!.textContent).toContain('a.jpg');
  await pointer('pointermove', 90, 80);
  await pointer('pointerup', 90, 80);
  await press('Remove from collage');
  await press('Tile again');
  expect(dialog()!.textContent).toContain('Collage of 2 photos');
  await press('Save JPEG');
  await until(() => expect(dialog()).toBeNull());
  expect(await names(`${FOLDER}\\_collages`)).toEqual(['Collage.jpg']);
});

test('a photo pulled away is dragged, and shows where it would go', async () => {
  const cell = (name: string) => [...page.querySelectorAll<HTMLElement>('.rbv-cell')].find((c) => c.textContent!.includes(name))!;
  const move = (type: string, x: number) => act(async () => {
    cell('a.jpg').dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', button: type === 'pointerdown' ? 0 : -1, buttons: 1, clientX: x, clientY: 0 }));
  });
  await move('pointerdown', 0);
  await move('pointermove', 3);
  expect(shell.dragged).toEqual([]);
  await move('pointermove', 10);
  await settle();
  const paths = [`${FOLDER}\\a.jpg`];
  expect(shell.dragged).toEqual([paths]);

  const at = (element: Element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  const hint = () => page.querySelector('.rbv-drop')?.textContent;
  await act(async () => shell.onDrag!({ kind: 'over', paths, ...at(cell('Album')), copies: false }));
  expect(hint()).toBe('Move to Album');
  await act(async () => shell.onDrag!({ kind: 'over', paths, ...at(cell('Album')), copies: true }));
  expect(hint()).toBe('Copy to Album');
  await act(async () => shell.onDrag!({ kind: 'over', paths, ...at(cell('b.jpg')), copies: false }));
  expect(hint()).toBeUndefined();
  await act(async () => shell.onDrag!({ kind: 'over', paths: ['D:\\x.jpg'], ...at(cell('b.jpg')), copies: false }));
  expect(hint()).toBe('Copy to P');
  await act(async () => shell.onDrag!({ kind: 'drop', paths, ...at(cell('Album')), copies: false }));
  await until(async () => expect(await names(`${FOLDER}\\Album`)).toEqual(['a.jpg']));
  expect(hint()).toBeUndefined();
});

test('menus go on to the programs a photo opens with', async () => {
  shell.apps = [{ id: 'paint', name: 'Paint' }];
  const cell = [...page.querySelectorAll<HTMLElement>('.rbv-cell')].find((c) => c.textContent!.includes('a.jpg'))!;
  await act(async () => void cell.querySelector('.rbv-picture')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 100 })));
  await act(async () => [...page.querySelectorAll<HTMLElement>('[role=menuitem]')].find((i) => i.textContent === 'Open with')!.click());
  await settle();
  const [menu, programs] = [...page.querySelectorAll<HTMLElement>('[role=menu]')];
  expect([...programs.querySelectorAll('[role=menuitem]')].map((i) => i.textContent)).toEqual(['Paint', 'Another Program…']);
  // Beside the first menu, which stays, and level with its line.
  expect(menu.textContent).toContain('Rename…');
  expect(programs.getBoundingClientRect().left).toBeCloseTo(menu.getBoundingClientRect().right - 4, 0);
  const line = [...menu.querySelectorAll('button')].find((b) => b.textContent === 'Open with')!;
  expect(programs.querySelector('button')!.getBoundingClientRect().top).toBeCloseTo(line.getBoundingClientRect().top, 0);
  await press('Paint');
  await settle();
  expect(shell.opened).toEqual([{ paths: [`${FOLDER}\\a.jpg`], app: 'paint' }]);
});

test('a menu opens another one beside it when the pointer rests, and the arrow keys go there and back', async () => {
  shell.apps = [{ id: 'paint', name: 'Paint' }];
  const menus = () => [...page.querySelectorAll<HTMLElement>('[role=menu]')];
  const line = (label: string) => [...page.querySelectorAll<HTMLElement>('[role=menuitem]')].find((i) => i.textContent === label)!;
  const enter = (label: string) => act(async () => void line(label).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
  const cell = [...page.querySelectorAll<HTMLElement>('.rbv-cell')].find((c) => c.textContent!.includes('a.jpg'))!;
  await act(async () => void cell.querySelector('.rbv-picture')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1190, clientY: 100 })));
  await enter('Open with');
  expect(menus()).toHaveLength(1);
  await settle(300);
  expect(menus()).toHaveLength(2);
  // At the right edge there is only room on the left.
  expect(menus()[1].getBoundingClientRect().right).toBeCloseTo(menus()[0].getBoundingClientRect().left + 4, 0);
  // Across other lines, but not for long.
  await enter('Compare');
  await settle(50);
  await enter('Paint');
  await settle(300);
  expect(menus()).toHaveLength(2);
  await enter('Compare');
  await settle(300);
  expect(menus()).toHaveLength(1);

  line('Open with').focus();
  await key('ArrowRight');
  expect(document.activeElement).toBe(line('Paint'));
  await key('ArrowLeft');
  expect(menus()).toHaveLength(1);
  expect(document.activeElement).toBe(line('Open with'));
  await key('ArrowRight');
  await key('Escape');
  expect(menus()).toHaveLength(1);
  await key('Escape');
  expect(menus()).toHaveLength(0);
});

test('the crop tool saves a copy beside the photo, which stays as it is', async () => {
  await act(async () => app.openPhoto('a.jpg'));
  await until(() => expect(app.viewer.shown).not.toBeNull());
  await key('KeyC');
  await until(() => expect(app.viewer.cropTool).not.toBeNull());
  await act(async () => app.viewer.cropTool!.setAspect('1:1'));
  await press('Save copy');
  await until(async () => expect(await names()).toEqual(['Album', 'a.jpg', 'a_crop.jpg', 'b.jpg', 'c.jpg']));
  const copy = await createImageBitmap(new Blob([await files.readFile(`${FOLDER}\\a_crop.jpg`)]));
  expect([copy.width, copy.height]).toEqual([40, 40]);
  // The tool is still open, and nothing is written about the photo itself.
  expect(app.viewer.cropTool).not.toBeNull();
  expect(app.culling.has('a.jpg')).toBe(false);
});

test('Ctrl+C in the viewer copies the picture, Ctrl+Alt+C the file', async () => {
  const written: ClipboardItem[] = [];
  vi.spyOn(navigator.clipboard, 'write').mockImplementation(async (items) => void written.push(...items));
  await act(async () => app.openPhoto('a.jpg'));
  await until(() => expect(app.viewer.shown).not.toBeNull());
  await key('KeyC', { ctrlKey: true });
  await until(() => expect(app.viewer.flash.text).toBe('Copied picture'));
  const picture = await createImageBitmap(await written[0].getType('image/png'));
  expect([picture.width, picture.height]).toEqual([60, 40]);
  await key('KeyC', { ctrlKey: true, altKey: true });
  await until(() => expect(app.viewer.flash.text).toBe('Copied a.jpg'));
  expect(shell.clipboard).toEqual([`${FOLDER}\\a.jpg`]);
});
