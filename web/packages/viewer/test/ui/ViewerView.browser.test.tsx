import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalStorageSettings, MemoryFileHost } from '../../src/host/index.ts';
import type { Picture, PictureRequest } from '../../src/imaging/index.ts';
import { AppModel, BrowserRoot } from '../../src/ui/index.ts';
import { FakePictures } from '../imaging/fakes.ts';
import { exifSegment, exifTiff, jpegOf } from '../imaging/photoFiles.ts';

const FOLDER = 'C:\\Photos';
const COLOURS = [[200, 40, 40], [40, 180, 60], [50, 60, 210]];

/** Photos of 3000 × 2000 in one colour each, made at the size that is asked for. */
class Plain extends FakePictures {
  override async decode(path: string, request: PictureRequest): Promise<Picture> {
    this.size = { width: 3000, height: 2000 };
    const picture = await super.decode(path, request);
    const width = request.maxPixels ? 600 : 3000;
    const height = (width / 3) * 2;
    const [r, g, b] = COLOURS[Number(/(\d+)\.jpg$/.exec(path)![1]) % 3];
    const pixels = new Uint8Array(width * height * 4);
    new Uint32Array(pixels.buffer).fill(0xff000000 | (b << 16) | (g << 8) | r);
    return { ...picture, width, height, pixels };
  }
}

let app: AppModel;
let root: Root;
let page: HTMLElement;
let pictures: Plain;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = new MemoryFileHost({ windows: true, can: { reveal: true } });
  await host.mkdir(FOLDER);
  for (let i = 0; i < 40; i++) await host.writeFileAtomic(`${FOLDER}\\IMG_${String(i).padStart(3, '0')}.jpg`, new Uint8Array(1));
  app = new AppModel({ files: host, pictures: (pictures = new Plain()), settings: new LocalStorageSettings('test.') });
  app.browser.sort = 'name';
  page = document.createElement('div');
  page.style.cssText = 'position: fixed; inset: 0; width: 1200px; height: 700px';
  document.body.append(page);
  root = createRoot(page);
  await act(async () => root.render(<BrowserRoot app={app} />));
  await act(async () => app.browse(FOLDER));
});

afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  localStorage.clear();
  app.dispose();
});

const settle = (ms = 0) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const until = (check: () => void) => vi.waitFor(async () => {
  await settle();
  check();
}, { timeout: 5000 });
const find = <E extends HTMLElement = HTMLElement>(selector: string) => page.querySelector<E>(selector);
const canvas = () => find<HTMLCanvasElement>('.rbv-viewer canvas')!;
const panel = (edge: string) => find(`.rbv-panel[data-edge=${edge}]`)!;
const key = (code: string, init: KeyboardEventInit = {}) =>
  act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init })));
const pointer = (type: string, x: number, y: number, target: Element = canvas()) => act(async () => {
  target.setPointerCapture = () => {};
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y }));
});
const open = async (name: string) => {
  const cell = [...page.querySelectorAll('.rbv-cell')].find((c) => c.textContent!.includes(name))!;
  await act(async () => {
    for (const type of ['click', 'click', 'dblclick']) cell.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });
  await until(() => expect(app.viewer.shown).not.toBeNull());
};

/** The colour on the screen at [x], [y]. */
async function colour(x: number, y: number): Promise<number[]> {
  await settle();
  app.viewer.zoom.onChange!();
  return new Promise((resolve) => requestAnimationFrame(() => {
    const copy = new OffscreenCanvas(1, 1).getContext('2d')!;
    const ratio = canvas().width / canvas().getBoundingClientRect().width;
    copy.drawImage(canvas(), -Math.floor(x * ratio), -Math.floor(y * ratio));
    resolve([...copy.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
  }));
}

test('a double click opens the photo over everything, and Esc goes back to where it ended', async () => {
  await open('IMG_004');
  expect(document.activeElement).toBe(find('.rbv-viewer'));
  expect(canvas().getAttribute('aria-label')).toBe('IMG_004.jpg, 5 of 40');
  expect(find('.rbv-viewer .rbv-spoken')!.textContent).toBe('IMG_004.jpg, 5 of 40');
  // 3:2 in 1200 × 700.
  expect(await colour(600, 350)).toEqual(COLOURS[1]);
  expect(await colour(80, 350)).toEqual(COLOURS[1]);
  expect(await colour(70, 350)).toEqual([0x12, 0x12, 0x12]);
  await key('ArrowRight');
  await until(() => expect(app.viewer.shown!.photo.id).toBe('IMG_005.jpg'));
  expect(await colour(600, 350)).toEqual(COLOURS[2]);
  await key('Escape');
  expect(find('.rbv-viewer')).toBeNull();
  expect([...app.browser.selection]).toEqual(['IMG_005.jpg']);
  await settle(20);
  // Only the thumbnails' and the store's own are left.
  app.images.clear();
  expect(pictures.alive).toBe(0);
});

test('Enter opens the photo and closes it, once however long it is held', async () => {
  await key('ArrowRight');
  await key('Enter');
  expect(app.viewer.isOpen).toBe(true);
  await key('Enter', { repeat: true });
  expect(app.viewer.isOpen).toBe(true);
  await key('Enter');
  expect(app.viewer.isOpen).toBe(false);
  await key('Enter', { repeat: true });
  expect(app.viewer.isOpen).toBe(false);
});

test('the photo follows the mouse when it is zoomed, with every pixel it has', async () => {
  await open('IMG_000');
  await key('KeyZ');
  await until(() => expect(app.viewer.full?.width).toBe(3000));
  expect(canvas().hasAttribute('data-zoomed')).toBe(true);
  const before = app.viewer.zoom.frame!;
  await pointer('pointerdown', 600, 300);
  await pointer('pointermove', 500, 260);
  await pointer('pointerup', 500, 260);
  const { x, y } = app.viewer.zoom.frame!;
  const ratio = canvas().width / canvas().getBoundingClientRect().width;
  expect([x - before.x, y - before.y].map((d) => Math.round(d / ratio))).toEqual([-100, -40]);
  await key('KeyZ');
  expect(app.viewer.zoom.isFit).toBe(true);
});

test('along the bottom edge a click goes on, and says where it is', async () => {
  await open('IMG_010');
  await pointer('pointermove', 900, 695);
  expect(canvas().dataset.band).toBe('next');
  expect(getComputedStyle(canvas()).cursor).toContain('blob:');
  await pointer('pointerdown', 900, 695);
  await pointer('pointerup', 900, 695);
  expect(app.viewer.index).toBe(11);
  await pointer('pointermove', 100, 695);
  await pointer('pointerdown', 100, 695);
  await pointer('pointerup', 100, 695);
  expect(app.viewer.index).toBe(10);
  expect(find('.rbv-pill[data-shown=true]')!.textContent).toBe('11 / 40');
});

test('a panel comes when the mouse rests at its edge, and goes when it leaves', async () => {
  await open('IMG_010');
  expect(panel('left').dataset.shown).toBe('false');
  await pointer('pointermove', 1, 350);
  await until(() => expect(panel('left').dataset.shown).toBe('true'));
  expect(panel('left').textContent).toContain('Zoom to 1:1');
  await pointer('pointermove', 600, 350);
  await until(() => expect(panel('left').dataset.shown).toBe('false'));
  await until(() => expect(panel('left').textContent).toBe(''));
});

test('a pinned panel makes room for the photo, and stays for the next time', async () => {
  await open('IMG_010');
  const before = app.viewer.zoom.frame!;
  await key('KeyI');
  await act(async () => void panel('right').querySelector<HTMLElement>('[aria-pressed]')!.click());
  await settle(20);
  const { x, width } = app.viewer.zoom.frame!;
  const ratio = canvas().width / canvas().getBoundingClientRect().width;
  expect((x + width) / ratio).toBeLessThanOrEqual(panel('right').getBoundingClientRect().left);
  expect(width).toBeLessThan(before.width);
  await key('Escape');
  await open('IMG_010');
  expect(panel('right').dataset.shown).toBe('true');
  expect(panel('right').textContent).toContain('3000 × 2000');
});

test('the filmstrip makes only what is in view, and goes to what is clicked', async () => {
  await open('IMG_012');
  await key('KeyB');
  await settle(50);
  const cells = () => [...panel('top').querySelectorAll<HTMLElement>('[role=option]')];
  expect(cells().length).toBeGreaterThan(5);
  expect(cells().length).toBeLessThan(30);
  await act(async () => void panel('top').querySelector<HTMLElement>('[title^="IMG_014"]')!.click());
  expect(app.viewer.current!.id).toBe('IMG_014.jpg');
});

test('the browser’s keys rest while the viewer is open', async () => {
  await open('IMG_010');
  await key('KeyA', { ctrlKey: true });
  expect(app.browser.selection.size).toBe(1);
  await key('Home');
  await key('ArrowLeft');
  expect(app.viewer.index).toBe(0);
});

const button = (within: HTMLElement, label: string) =>
  [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.ariaLabel ?? b.textContent)!.startsWith(label))!;
const press = (element: HTMLElement) => act(async () => element.click());

test('the details show the histogram, which marks what is clipped, and the rating', async () => {
  COLOURS[1] = [255, 60, 60];
  try {
    await open('IMG_010');
    await key('KeyI');
    const histogram = button(panel('right'), 'Histogram');
    expect(histogram.ariaLabel).toBe('Histogram, shadows clipped 0.0%, highlights clipped 100%');
    await press(histogram);
    expect(histogram.ariaPressed).toBe('true');
    expect(await colour(500, 350)).toEqual([255, 0, 0]);
    await key('KeyJ');
    expect(await colour(500, 350)).toEqual([255, 60, 60]);
  } finally {
    COLOURS[1] = [40, 180, 60];
  }
  app.hosts.settings.set('culling.autoAdvance', false);
  await press(button(panel('right'), '4 stars'));
  await press(button(panel('right'), 'Pick'));
  expect(app.culling.rating('IMG_010.jpg')).toEqual({ stars: 4, flag: 'pick' });
  expect(panel('right').querySelectorAll('.rbv-star[data-lit=true]')).toHaveLength(4);
  expect(canvas().ariaLabel).toContain('4 stars, picked');
});

test('every tag can be searched, and typing there isn’t rating', async () => {
  const { files } = app.hosts;
  await files.writeFileAtomic(`${FOLDER}\\IMG_000.jpg`, jpegOf(exifSegment(exifTiff({ 0x010f: 'Maker', 0x0110: 'Model 7' }))));
  await act(async () => app.browser.reload());
  await open('IMG_000');
  await key('KeyI');
  await until(() => expect(panel('right').textContent).toContain('Maker Model 7'));
  expect(panel('right').textContent).toContain('Not recorded (manual or adapted lens)');
  await press(button(panel('right'), 'Show all metadata'));
  await until(() => expect(panel('right').querySelector('.rbv-tags')).not.toBeNull());
  const search = panel('right').querySelector<HTMLInputElement>('.rbv-tags input')!;
  search.focus();
  await key('Digit5');
  expect(app.culling.rating('IMG_000.jpg').stars).toBe(0);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zebra');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(panel('right').textContent).toContain('No tag has “zebra” in its name or value.');
});

test('Delete asks first; Esc leaves the photo, Enter moves it, Ctrl+Z gets it back', async () => {
  await open('IMG_010');
  await key('Delete');
  const dialog = find<HTMLDialogElement>('dialog')!;
  expect(dialog.textContent).toContain('Move 1 photo to the Recycle Bin?');
  await key('ArrowRight');
  expect(app.viewer.index).toBe(10);
  await act(async () => void dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect([find('dialog'), document.activeElement]).toEqual([null, find('.rbv-viewer')]);
  await key('Delete');
  expect(document.activeElement!.textContent).toBe('Move to Recycle Bin');
  await press(document.activeElement as HTMLElement);
  await until(() => expect(app.viewer.current!.id).toBe('IMG_011.jpg'));
  expect(app.viewer.photos).toHaveLength(39);
  await key('KeyZ', { ctrlKey: true });
  await until(() => expect(app.viewer.photos).toHaveLength(40));
});

test('C draws a crop over the photo, dragged by its corners, and Enter shows it cropped', async () => {
  vi.spyOn(app.culling, 'orientationShown').mockResolvedValue(1);
  await open('IMG_004');
  await key('KeyC');
  await until(() => expect(page.querySelector('.rbv-crop')).not.toBeNull());
  const overlay = page.querySelector('.rbv-crop')!;
  const place = app.viewer.zoom.place!;
  // Above the bar, and away from the edges.
  expect(place.y).toBeGreaterThan(20);
  expect(place.y + place.height).toBeLessThan(find('.rbv-tool-bar')!.getBoundingClientRect().top);
  await act(async () => [...page.querySelectorAll<HTMLElement>('.rbv-tool-bar [role=radio]')].find((b) => b.textContent === 'Free')!.click());
  await pointer('pointerdown', place.x + 2, place.y + 2, overlay);
  await pointer('pointermove', place.x + 2 + place.width / 2, place.y + 2 + place.height / 2, overlay);
  await pointer('pointerup', place.x + 2 + place.width / 2, place.y + 2 + place.height / 2, overlay);
  const { crop } = app.viewer.cropTool!;
  expect([crop.left, crop.top, crop.right, crop.bottom].map((v) => Number(v.toFixed(3)))).toEqual([0.5, 0.5, 1, 1]);
  await key('Enter');
  await until(() => expect(page.querySelector('.rbv-crop')).toBeNull());
  expect(app.viewer.isOpen).toBe(true);
  expect(app.viewer.shownSize).toEqual({ width: 1500, height: 1000 });
});

test('photos side by side: a click takes the better one, the keys rate it, and Esc goes back to it', async () => {
  await act(async () => app.openCompare(['IMG_003.jpg', 'IMG_004.jpg']));
  await until(() => expect(app.compare.panes.every((pane) => pane.preview)).toBe(true));
  const canvases = () => [...page.querySelectorAll('.rbv-pane canvas')];
  const names = () => [...page.querySelectorAll('.rbv-pane')].map((pane) => pane.querySelector('.rbv-pill')!.textContent);
  const [left, right] = canvases().map((c) => c.getBoundingClientRect());
  expect([left.width, right.left - left.right]).toEqual([599, 2]);
  const press = async (x: number) => {
    await pointer('pointerdown', x, 300, canvases()[1]);
    await pointer('pointerup', x, 300, canvases()[1]);
    await act(async () => void canvases()[1].dispatchEvent(new PointerEvent('click', { bubbles: true, detail: 1, pointerType: 'mouse' })));
  };
  await press(900);
  expect(names()).toEqual(['IMG_005.jpg', 'IMG_004.jpg']);
  expect(page.querySelector('.rbv-pane[aria-current=true] .rbv-pill')!.textContent).toBe('IMG_004.jpg');
  await key('Digit3');
  expect(app.culling.rating('IMG_004.jpg').stars).toBe(3);
  await key('Escape');
  expect([page.querySelector('.rbv-compare'), app.browser.anchor]).toEqual([null, 'IMG_004.jpg']);
});

test('the slideshow’s bar goes when the pointer rests, and slides fade into each other', async () => {
  app.hosts.settings.set('viewer.slideshowSeconds', 1);
  await open('IMG_004');
  await key('KeyS');
  expect(find('.rbv-tool-bar')!.textContent).toContain('1 / 36');
  await until(() => expect(page.querySelector('.rbv-fade')).not.toBeNull());
  await until(() => expect(app.viewer.shown!.photo.id).toBe('IMG_005.jpg'));
  await vi.waitFor(() => expect(find('.rbv-tool-bar')!.dataset.shown).toBe('false'), { timeout: 4000 });
  await pointer('pointermove', 400, 300);
  expect(find('.rbv-tool-bar')!.dataset.shown).toBe('true');
  await key('Escape');
  expect([find('.rbv-tool-bar'), app.viewer.isOpen]).toEqual([null, true]);
});
