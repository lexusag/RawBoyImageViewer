import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TauriShellHost } from '../src/host-tauri/index.ts';

// What the page does with what it is told; the rest is checked in a real window (`test/tauri`).
let shell: TauriShellHost;
let calls: string[];
let confirmed: boolean;
let tell: (event: object) => void;

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  calls = [];
  confirmed = false;
  mockIPC((command, args: any) => {
    const name = command.replace('plugin:rawboy-shell|', '');
    if (name === 'connect') tell = args.page.onmessage;
    else calls.push(name === 'ask_quit' ? `${name}: ${args.message}` : name);
    return name === 'ask_quit' ? confirmed : undefined;
  });
  shell = new TauriShellHost();
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

test('paths wait for the first who wants them', () => {
  tell({ kind: 'open', paths: ['C:\\a.raf'], options: {} });
  const heard: unknown[] = [];
  const stop = shell.onOpenPaths((paths, options) => heard.push([paths, options]));
  expect(heard).toEqual([[['C:\\a.raf'], {}]]);
  tell({ kind: 'open', paths: [], options: { auto: ['C:\\b.raf'] } });
  expect(heard[1]).toEqual([[], { auto: ['C:\\b.raf'] }]);
  stop();
  tell({ kind: 'open', paths: ['C:\\c.raf'], options: {} });
  expect(heard.length).toBe(2);
});

test('tells of little memory and of graphics that stopped, until nobody listens', () => {
  const heard: unknown[] = [];
  const stop = shell.onLowMemory(() => heard.push('memory'));
  shell.onGraphicsStopped(({ reason, exitCode }) => heard.push([reason, exitCode]));
  tell({ kind: 'lowMemory' });
  tell({ kind: 'graphicsStopped', reason: 3, exitCode: 5 });
  stop();
  tell({ kind: 'lowMemory' });
  expect(heard).toEqual(['memory', [3, 5]]);
});

test('quits when no guard objects', async () => {
  const order: string[] = [];
  shell.confirmQuit(async () => (order.push('one'), null));
  shell.confirmQuit(async () => (order.push('two'), null));
  shell.confirmQuit(async () => (order.push('gone'), null))();
  tell({ kind: 'closing' });
  await settled();
  expect(order).toEqual(['one', 'two']);
  expect(calls).toEqual(['closing', 'quit']);
});

test('asks for each question, and stays when the answer is no', async () => {
  shell.confirmQuit(async () => ({ message: 'Still exporting.', confirmLabel: 'Quit Anyway' }));
  shell.confirmQuit(() => Promise.reject(new Error('IMG_1.xmp is in use')));
  tell({ kind: 'closing' });
  await settled();
  expect(calls).toEqual(['closing', 'ask_quit: Still exporting.']);
  confirmed = true;
  tell({ kind: 'closing' });
  await settled();
  expect(calls.slice(2)).toEqual(['closing', 'ask_quit: Still exporting.', 'ask_quit: IMG_1.xmp is in use', 'quit']);
});

test('closing twice asks once', async () => {
  let asked = 0;
  shell.confirmQuit(async () => {
    asked++;
    await settled();
    return null;
  });
  tell({ kind: 'closing' });
  tell({ kind: 'closing' });
  await settled();
  await settled();
  expect(asked).toBe(1);
});

test('files over the window are told in CSS pixels, and the drop with the paths from when they came in', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  const heard: unknown[] = [];
  const stop = shell.onFileDrag((drag) => heard.push(drag));
  tell({ kind: 'drag', phase: 'over', paths: ['C:\\a.raf'], x: 20, y: 40, copies: false, dropped: false });
  tell({ kind: 'drag', phase: 'over', paths: null, x: 30, y: 40, copies: true, dropped: false });
  tell({ kind: 'drag', phase: 'over', paths: null, x: 30, y: 40, copies: true, dropped: true });
  tell({ kind: 'drag', phase: 'leave' });
  const paths = ['C:\\a.raf'];
  expect(heard).toEqual([
    { kind: 'over', paths, x: 10, y: 20, copies: false }, { kind: 'over', paths, x: 15, y: 20, copies: true },
    { kind: 'drop', paths, x: 15, y: 20, copies: true }, { kind: 'leave' },
  ]);
  stop();
});

test('a drop nobody takes is something to open', () => {
  const heard: unknown[] = [];
  shell.onOpenPaths((paths) => heard.push(paths));
  tell({ kind: 'drag', phase: 'over', paths: ['C:\\a.raf'], x: 0, y: 0, copies: false, dropped: false });
  tell({ kind: 'drag', phase: 'over', paths: null, x: 0, y: 0, copies: false, dropped: true });
  expect(heard).toEqual([['C:\\a.raf']]);
});
