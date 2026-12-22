import { invoke } from '@tauri-apps/api/core';
import { expect, test } from 'vitest';
import { SharedBuffers, TauriFileHost, TauriShellHost, type SharedRef } from '../../src/host-tauri/index.ts';
import { fileHostContract } from '../../src/host/contract.ts';
import { runAll } from './tinyVitest.ts';

const host = new TauriFileHost();
const shell = new TauriShellHost();
const shared = new SharedBuffers();
const newFolder = () => invoke<string>('test_folder');

fileHostContract('TauriFileHost', async () => ({ host, folder: await newFolder() }));

test('the page is cross-origin isolated, as the apps are', () => {
  expect(crossOriginIsolated).toBe(true);
});

test('file URLs work in <img>', async () => {
  const canvas = new OffscreenCanvas(3, 2);
  canvas.getContext('2d');
  const png = await (await canvas.convertToBlob()).arrayBuffer();
  const path = host.paths.join(await newFolder(), 'Київ #1 100%.png');
  await host.writeFileAtomic(path, new Uint8Array(png));
  const image = new Image();
  image.src = (await host.fileUrl(path)).url;
  await image.decode();
  expect([image.naturalWidth, image.naturalHeight]).toEqual([3, 2]);
});

test('file URLs give ranges', async () => {
  const path = host.paths.join(await newFolder(), 'a.bin');
  await host.writeFileAtomic(path, new TextEncoder().encode('0123456789') as Uint8Array<ArrayBuffer>);
  const { url } = await host.fileUrl(path);
  const get = async (range: string) => {
    const answer = await fetch(url, { headers: { Range: range } });
    return [answer.status, await answer.text()];
  };
  expect(await get('bytes=2-4')).toEqual([206, '234']);
  expect(await get('bytes=7-')).toEqual([206, '789']);
  expect(await get('bytes=-2')).toEqual([206, '89']);
  expect(await get('bytes=10-')).toEqual([416, '']);
});

test('large files come through whole', async () => {
  const path = host.paths.join(await newFolder(), 'large.bin');
  const bytes = new Uint8Array(50 << 20);
  for (let i = 0; i < bytes.length; i += 4093) bytes[i] = i % 251;
  const time = async <T>(what: string, work: Promise<T>) => {
    const start = performance.now();
    const result = await work;
    await report(`     50 MB, ${what}: ${Math.round(performance.now() - start)} ms`);
    return result;
  };
  const same = (b: Uint8Array) => b.length === bytes.length && b.every((v, i) => v === bytes[i]);
  await time('write', host.writeFileAtomic(path, bytes));
  expect(same(await time('readFile', host.readFile(path)))).toBe(true);
  const { url } = await host.fileUrl(path);
  const fetched = await time('fetch of its URL', fetch(url).then((r) => r.arrayBuffer()));
  expect(same(new Uint8Array(fetched))).toBe(true);
});

const share = (length: number) => invoke<{ bytes: SharedRef; ms: number }>('share', { length });

test('shared memory arrives as it was written, without a copy', async () => {
  const length = 300 << 20;
  await share(1 << 20).then(async ({ bytes }) => shared.release(await shared.take(bytes)));
  const { bytes, ms } = await share(length);
  const start = performance.now();
  const buffer = await shared.take(bytes);
  await report(`     300 MB: ${ms.toFixed(1)} ms in the app, then ${(performance.now() - start).toFixed(1)} ms in the page`);
  expect(buffer.byteLength).toBe(length);
  const seen = new Uint8Array(buffer);
  let wrong = 0;
  for (let i = 0; i < length; i += 4093) if (seen[i] !== i % 251 || seen[i + 1] !== 0) wrong++;
  expect(wrong).toBe(0);
  // Writing is allowed: in read-only memory it would end the page.
  seen[0] = 7;
  shared.release(buffer);
  expect(buffer.byteLength).toBe(0);
});

test('shared memory is given back', async () => {
  const before = await invoke<number>('memory_in_use');
  // 12.5 GB each way.
  for (let i = 0; i < 200; i++) {
    const { bytes } = await share(64 << 20);
    shared.release(await shared.take(bytes));
    await invoke('share_and_drop', { length: 64 << 20 });
  }
  const more = async () => (await invoke<number>('memory_in_use')) - before;
  await expect.poll(async () => (await more()) < 1024, { timeout: 5000 }).toBe(true);
  await report(`     after 400 times 64 MB, ${Math.round(await more())} MB more in use`);
  // What a page that only forgets them costs: the collector frees them when it likes.
  let most = 0;
  for (let i = 0; i < 60; i++) {
    await shared.take((await share(64 << 20)).bytes);
    most = Math.max(most, await more());
  }
  await report(`     60 times 64 MB without release: up to ${Math.round(most)} MB more in use, ${Math.round(await more())} at the end`);
  await expect(share(0)).rejects.toMatchObject({ code: 'invalid' });
});

test('shows a file in Explorer', async () => {
  const folder = await newFolder();
  const path = host.paths.join(folder, 'a, b.jpg');
  await expect(host.reveal(path)).rejects.toMatchObject({ code: 'notFound' });
  await host.writeFileAtomic(path, new Uint8Array(1));
  await host.reveal(path);
});

test('refuses paths that are not absolute', async () => {
  for (const path of ['', 'a.jpg', '..\\a.jpg', '\\\\.\\PhysicalDrive0']) {
    await expect(host.stat(path)).rejects.toMatchObject({ name: 'HostError', code: 'invalid' });
    await expect(host.writeFileAtomic(path, new Uint8Array(1))).rejects.toMatchObject({ code: 'invalid' });
  }
});

test('dialogs give nothing when cancelled', async () => {
  const cancelled = async <T>(dialog: Promise<T>) => {
    expect(await invoke('cancel_dialog')).toBe(true);
    return dialog;
  };
  expect(await cancelled(shell.pickFolder())).toBe(null);
  expect(await cancelled(shell.pickSaveFolder())).toBe(null);
  const filters = [{ name: 'Photos', extensions: ['dng', 'cr3'] }];
  expect(await cancelled(shell.pickFiles(filters, { multiple: true }))).toEqual([]);
});

test('files go on the clipboard', async () => {
  const folder = await newFolder();
  const paths = ['Київ 1.jpg', 'b.jpg'].map((name) => host.paths.join(folder, name));
  await expect(shell.copyFilesToClipboard(paths)).rejects.toMatchObject({ code: 'notFound' });
  for (const path of paths) await host.writeFileAtomic(path, new Uint8Array(1));
  await shell.copyFilesToClipboard(paths);
  expect(await invoke('files_on_clipboard')).toEqual(paths);
});

test('only web pages open in the browser', async () => {
  for (const url of ['http://example.com', 'file:///C:/Windows/notepad.exe', 'C:\\Windows\\notepad.exe', 'ms-settings:', '']) {
    await expect(shell.openExternal(url)).rejects.toMatchObject({ code: 'invalid' });
  }
});

test('a second start hands over what it should open', async () => {
  const folder = await newFolder();
  const path = host.paths.join(folder, 'Київ 1.raf');
  await host.writeFileAtomic(path, new Uint8Array(1));
  const heard: unknown[] = [];
  const stop = shell.onOpenPaths((paths, options) => heard.push([paths, options]));
  expect(await invoke('start_again', { folder, args: ['Київ 1.raf', 'none.raf'] })).toBe(0);
  expect(await invoke('start_again', { folder, args: ['--auto', path, '--import-as', 'film'] })).toBe(0);
  await expect.poll(() => heard.length, { timeout: 5000 }).toBe(2);
  expect(heard).toEqual([[[path], {}], [[], { auto: [path], 'import-as': ['film'] }]]);
  stop();
});

test('the window fills the display and comes back', async () => {
  const displays = await shell.windows.displays();
  expect(displays.length).toBeGreaterThan(0);
  expect(displays[0].width).toBeGreaterThan(0);
  const before = [innerWidth, innerHeight];
  await shell.windows.enterFullScreen();
  expect(await shell.windows.isFullScreen()).toBe(true);
  const filled = () => displays.some((d) => Math.round(innerWidth * devicePixelRatio) === d.width);
  await expect.poll(filled, { timeout: 5000 }).toBe(true);
  await shell.windows.leaveFullScreen();
  expect(await shell.windows.isFullScreen()).toBe(false);
  await expect.poll(() => innerWidth === before[0] && innerHeight === before[1], { timeout: 5000 }).toBe(true);
});

test('a menu bar takes its place above the page', async () => {
  const before = innerHeight;
  await shell.setMenu(
    [
      {
        label: '&File',
        items: [
          { id: 'open', label: '&Open…', keys: 'Ctrl+O' },
          { separator: true },
          { label: '&More', items: [{ id: 'grid', label: '&Grid', checked: true, enabled: false }] },
        ],
      },
    ],
    () => {},
  );
  await expect.poll(() => innerHeight < before, { timeout: 5000 }).toBe(true);
  await shell.updateMenu({ open: { enabled: false }, grid: { checked: false, enabled: true }, none: { enabled: true } });
  await shell.setMenu([], () => {});
  await expect.poll(() => innerHeight === before, { timeout: 5000 }).toBe(true);
});

test('progress and notifications are taken', async () => {
  await shell.setProgress(0.5);
  await shell.setProgress(null);
  await shell.notify('Contract <test>', '2 photos & 1 sidecar');
});

test('the window stays when the user cancels quitting', async () => {
  const stop = shell.confirmQuit(async () => ({ message: 'An export is running.', confirmLabel: 'Quit Anyway' }));
  await invoke('close');
  expect(await invoke('cancel_dialog')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 500));
  stop();
});

const report = (line: string) => invoke('report', { line });
void runAll(report).then(async (failed) => {
  // The app ends only if closing the window works, and with a failure unless the guard was asked.
  shell.confirmQuit(async () => {
    await invoke('finish', { failed });
    return null;
  });
  await invoke('close');
});
