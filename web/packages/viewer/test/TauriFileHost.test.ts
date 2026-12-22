import { clearMocks, mockConvertFileSrc, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TauriFileHost } from '../src/host-tauri/index.ts';
import type { FileChange } from '../src/host/index.ts';

// What goes over to Rust and back; whether Rust does it right is checked in a real window (`test/tauri`).
const host = new TauriFileHost();
let calls: [string, unknown][];
let answer: (command: string, args: any) => unknown;

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  calls = [];
  answer = () => undefined;
  mockIPC((command, args) => {
    calls.push([command.replace('plugin:rawboy-host|', ''), args]);
    return answer(command, args);
  });
  mockConvertFileSrc('windows');
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

test('failures become HostErrors', async () => {
  answer = () => Promise.reject({ code: 'busy', message: 'open elsewhere' });
  await expect(host.readFile('C:\\a')).rejects.toMatchObject({ name: 'HostError', code: 'busy', message: 'open elsewhere' });
  answer = () => Promise.reject('rawboy-host.stat not allowed');
  await expect(host.stat('C:\\a')).rejects.toMatchObject({ name: 'HostError', code: 'io' });
  calls = [];
  await expect(host.readRange('C:\\a', -1, 5)).rejects.toMatchObject({ code: 'invalid' });
  expect(calls).toEqual([]);
});

test('never replaces unasked', async () => {
  await host.move('C:\\a', 'C:\\b');
  await host.copy('C:\\a', 'C:\\b', { replace: true });
  expect(calls).toEqual([
    ['move_to', { from: 'C:\\a', to: 'C:\\b', replace: false }],
    ['copy', { from: 'C:\\a', to: 'C:\\b', replace: true }],
  ]);
});

test('file URLs escape the path, and say what is missing', async () => {
  answer = () => ({ kind: 'file' });
  expect((await host.fileUrl('C:\\a #1.jpg')).url).toBe('http://rbfile.localhost/C%3A%5Ca%20%231.jpg');
  answer = () => ({ kind: 'folder' });
  await expect(host.fileUrl('C:\\a')).rejects.toMatchObject({ code: 'wrongKind' });
});

test('recycling tells each path how it went', async () => {
  answer = () => [
    { token: 'T', error: null },
    { token: null, error: { code: 'notFound', message: 'gone' } },
  ];
  const { recycled, failed } = await host.recycle(['C:\\a', 'C:\\b']);
  expect(recycled).toEqual([{ path: 'C:\\a', token: 'T' }]);
  expect(failed).toMatchObject([{ path: 'C:\\b', error: { name: 'HostError', code: 'notFound' } }]);
});

test('a stopped watcher says nothing more, and is stopped once', async () => {
  let send!: (change: { structural: string[]; modified: string[] }) => void;
  answer = (command, args) => {
    if (command.endsWith('|watch')) send = args.onChange.onmessage;
    return 7;
  };
  const heard: FileChange[] = [];
  const stop = await host.watch('C:\\', (change) => heard.push(change));
  send({ structural: ['a'], modified: ['b'] });
  stop();
  stop();
  send({ structural: ['late'], modified: [] });
  expect(heard).toEqual([{ structural: new Set(['a']), modified: new Set(['b']) }]);
  expect(calls.filter(([command]) => command === 'unwatch')).toEqual([['unwatch', { id: 7 }]]);
});
