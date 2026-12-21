// In Chrome, on the page's own storage: its folders are the same handles a picked folder gives, without a picker.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { fileHostContract } from '../src/host/contract.ts';
import { BrowserFileHost } from '../src/host/index.ts';

let count = 0;

async function subject() {
  const storage = await navigator.storage.getDirectory();
  const name = `test-${count++}`;
  const handle = await storage.getDirectoryHandle(name, { create: true });
  const host = new BrowserFileHost();
  const folder = await host.addFolder(handle);
  return { host, folder, handle, cleanUp: () => storage.removeEntry(name, { recursive: true }) };
}

fileHostContract('BrowserFileHost', subject);

describe('without the browser\'s own move', () => {
  const prototype = FileSystemFileHandle.prototype as { move?: unknown };
  const move = Object.getOwnPropertyDescriptor(prototype, 'move');
  beforeEach(() => void delete prototype.move);
  afterEach(() => void (move && Object.defineProperty(prototype, 'move', move)));
  fileHostContract('BrowserFileHost', subject);
});

test('a folder keeps its path, and another one of its name gets its own', async () => {
  const { host, folder, handle, cleanUp } = await subject();
  expect(await host.addFolder(handle)).toBe(folder);
  const inner = await handle.getDirectoryHandle(handle.name, { create: true });
  expect(await host.addFolder(inner)).toBe(`${folder} (2)`);
  expect(await (await host.folderHandle(`${folder} (2)`)).isSameEntry(inner)).toBe(true);
  expect((await host.places()).map((p) => p.path)).toEqual([folder, `${folder} (2)`]);
  await cleanUp();
});

test('picked files can be read, and copied out, but not changed', async () => {
  const { host, folder, cleanUp } = await subject();
  const picked = host.addFiles([new File(['abc'], 'a.dng'), new File(['x'], 'a.xmp')], 'Picked photos');
  expect(picked).toBe('/Picked photos');
  expect((await host.listFolder(picked)).map((e) => [e.name, e.size])).toEqual([['a.dng', 3], ['a.xmp', 1]]);
  expect((await host.stat(picked)).kind).toBe('folder');
  expect(await (await host.file(`${picked}/a.dng`)).text()).toBe('abc');
  await expect(host.writeFileAtomic(`${picked}/a.xmp`, new Uint8Array())).rejects.toMatchObject({ code: 'denied' });
  await expect(host.move(`${picked}/a.dng`, `${folder}/a.dng`)).rejects.toMatchObject({ code: 'denied' });
  await expect(host.mkdir(`${picked}/sub`)).rejects.toMatchObject({ code: 'denied' });
  await expect(host.readFile(`${picked}/none`)).rejects.toMatchObject({ code: 'notFound' });
  await host.copy(picked, `${folder}/copy`);
  expect(new TextDecoder().decode(await host.readFile(`${folder}/copy/a.dng`))).toBe('abc');
  await cleanUp();
});

test('a path cannot climb out of its folder', async () => {
  const { host, folder, cleanUp } = await subject();
  for (const path of [`${folder}/../x`, `${folder}//x`, `${folder}/./x`, 'x', '', '/']) {
    await expect(host.readFile(path)).rejects.toMatchObject({ code: 'invalid' });
  }
  await cleanUp();
});
