import { invoke } from '@tauri-apps/api/core';
import { expect, test } from 'vitest';
import { TauriFileHost } from '../../src/host-tauri/index.ts';
import { fileHostContract } from '../../src/host/contract.ts';
import { runAll } from './tinyVitest.ts';

const host = new TauriFileHost();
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

const report = (line: string) => invoke('report', { line });
void runAll(report).then((failed) => invoke('finish', { failed }));
