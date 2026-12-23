import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TauriCrashReports } from '../src/host-tauri/index.ts';

let written: { command: string; what: string; detail: string }[];

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  written = [];
  mockIPC((command, args: any) => void written.push({ command: command.replace('plugin:rawboy-shell|', ''), ...args }));
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

test('writes down what nothing caught, each only once', () => {
  const page = new EventTarget();
  new TauriCrashReports().catchErrors(page as Window);
  const tell = (type: string, values: object) => page.dispatchEvent(Object.assign(new Event(type), values));
  const error = new Error('no such photo');
  tell('error', { error, message: 'Uncaught Error: no such photo' });
  tell('error', { error, message: 'Uncaught Error: no such photo' });
  tell('error', { message: 'ResizeObserver loop completed with undelivered notifications.' });
  tell('unhandledrejection', { reason: 'cancelled' });
  expect(written).toEqual([
    { command: 'crash_error', what: 'An error in the page', detail: error.stack },
    { command: 'crash_error', what: 'Work in the page failed', detail: 'cancelled' },
  ]);
});

test('stops writing when there is no end to it', () => {
  const crashes = new TauriCrashReports();
  for (let i = 0; i < 100; i++) crashes.error('An error in the page', `number ${i}`);
  expect(written.length).toBe(20);
});
