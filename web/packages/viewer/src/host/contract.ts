import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { FileChange, FileHost, Unsubscribe } from './FileHost.ts';
import type { HostErrorCode } from './HostError.ts';

/** A host to test, and an empty folder on it that the tests may do anything in. */
export interface ContractSubject {
  host: FileHost;
  folder: string;
  cleanUp?: () => Promise<void> | void;
}

const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

/**
 * What every `FileHost` has to do, as tests: call it from a test file with a way to make the host. Tests for abilities the
 * host doesn't have (`can`) check that it says so.
 */
export function fileHostContract(name: string, make: () => Promise<ContractSubject>) {
  describe(`${name} keeps the FileHost contract`, () => {
    let subject: ContractSubject;
    let host: FileHost;
    let folder: string;

    beforeEach(async () => {
      subject = await make();
      ({ host, folder } = subject);
    });
    afterEach(() => subject.cleanUp?.());

    const at = (...names: string[]) => names.reduce((path, n) => host.paths.join(path, n), folder);
    const names = async (path = folder) => (await host.listFolder(path)).map((e) => e.name).sort();
    const read = async (...path: string[]) => text(await host.readFile(at(...path)));
    const fails = (work: Promise<unknown>, code: HostErrorCode) => expect(work).rejects.toMatchObject({ name: 'HostError', code });

    test('writes, reads and replaces a file', async () => {
      await host.writeFileAtomic(at('IMG_1.xmp'), bytes('one, and longer'));
      expect(await read('IMG_1.xmp')).toBe('one, and longer');
      await host.writeFileAtomic(at('IMG_1.xmp'), bytes('two'));
      expect(await read('IMG_1.xmp')).toBe('two');
      await host.writeFileAtomic(at('empty'), bytes(''));
      expect(await read('empty')).toBe('');
      expect(await names()).toEqual(['IMG_1.xmp', 'empty']);
    });

    test('takes names in any script', async () => {
      const name = 'Київ é 写真 (1) #%&+.jpg';
      await host.writeFileAtomic(at(name), bytes('x'));
      expect(await names()).toEqual([name]);
      expect(await read(name)).toBe('x');
    });

    test('lists files and folders, hidden ones marked', async () => {
      await host.writeFileAtomic(at('a.jpg'), bytes('abc'));
      await host.writeFileAtomic(at('.hidden'), bytes(''));
      await host.mkdir(at('sub', 'deep'));
      const entries = new Map((await host.listFolder(folder)).map((e) => [e.name, e]));
      expect([...entries.keys()].sort()).toEqual(['.hidden', 'a.jpg', 'sub']);
      expect(entries.get('a.jpg')).toMatchObject({ kind: 'file', hidden: false, onlineOnly: false });
      expect([3, null]).toContain(entries.get('a.jpg')!.size);
      expect(entries.get('.hidden')!.hidden).toBe(true);
      expect(entries.get('sub')).toMatchObject({ kind: 'folder', size: null, hidden: false });
    });

    test('describes a file and a folder', async () => {
      const before = Date.now();
      await host.writeFileAtomic(at('a.jpg'), bytes('abc'));
      const stat = await host.stat(at('a.jpg'));
      expect(stat).toMatchObject({ kind: 'file', size: 3, onlineOnly: false });
      // Disks round times, some to two seconds.
      expect(Math.abs(stat.modified! - before)).toBeLessThan(10_000);
      expect(await host.stat(folder)).toMatchObject({ kind: 'folder', size: null });
    });

    test('reads ranges, cut at the end of the file', async () => {
      await host.writeFileAtomic(at('a'), bytes('0123456789'));
      const range = async (start: number, length: number) => text(await host.readRange(at('a'), start, length));
      expect(await range(0, 4)).toBe('0123');
      expect(await range(6, 2)).toBe('67');
      expect(await range(8, 100)).toBe('89');
      expect(await range(10, 5)).toBe('');
      expect(await range(50, 5)).toBe('');
      expect(await range(3, 0)).toBe('');
      await fails(host.readRange(at('a'), -1, 5), 'invalid');
      await fails(host.readRange(at('a'), 0, 1.5), 'invalid');
    });

    test('gives a URL to fetch', async () => {
      await host.writeFileAtomic(at('a b#.txt'), bytes('0123456789'));
      const file = await host.fileUrl(at('a b#.txt'));
      expect(await (await fetch(file.url)).text()).toBe('0123456789');
      file.release();
    });

    test('says what is missing or of the wrong kind', async () => {
      await host.writeFileAtomic(at('file'), bytes('x'));
      await host.mkdir(at('sub'));
      await fails(host.readFile(at('none')), 'notFound');
      await fails(host.readRange(at('none'), 0, 1), 'notFound');
      await fails(host.fileUrl(at('none')), 'notFound');
      await fails(host.stat(at('none')), 'notFound');
      await fails(host.listFolder(at('none')), 'notFound');
      await fails(host.move(at('none'), at('other')), 'notFound');
      await fails(host.copy(at('none'), at('other')), 'notFound');
      await fails(host.writeFileAtomic(at('none', 'file'), bytes('x')), 'notFound');
      await fails(host.move(at('file'), at('none', 'file')), 'notFound');
      await fails(host.readFile(at('sub')), 'wrongKind');
      await fails(host.listFolder(at('file')), 'wrongKind');
      await fails(host.writeFileAtomic(at('sub'), bytes('x')), 'wrongKind');
      await fails(host.mkdir(at('file')), 'wrongKind');
      expect(await read('file')).toBe('x');
      expect(await names()).toEqual(['file', 'sub']);
    });

    test('makes folders, also ones that are there', async () => {
      await host.mkdir(at('a', 'b', 'c'));
      await host.writeFileAtomic(at('a', 'b', 'c', 'file'), bytes('x'));
      await host.mkdir(at('a', 'b', 'c'));
      expect(await read('a', 'b', 'c', 'file')).toBe('x');
    });

    test('moves and renames files without overwriting', async () => {
      await host.mkdir(at('_bin'));
      await host.writeFileAtomic(at('a'), bytes('a'));
      await host.writeFileAtomic(at('b'), bytes('b'));
      await fails(host.move(at('a'), at('b')), 'exists');
      expect([await read('a'), await read('b')]).toEqual(['a', 'b']);

      await host.move(at('a'), at('_bin', 'a-1'));
      expect(await names()).toEqual(['_bin', 'b']);
      expect(await read('_bin', 'a-1')).toBe('a');

      await fails(host.move(at('b'), at('_bin'), { replace: true }), 'exists');
      await host.move(at('b'), at('_bin', 'a-1'), { replace: true });
      expect(await read('_bin', 'a-1')).toBe('b');
      expect(await names()).toEqual(['_bin']);
    });

    test('renames to another case', async () => {
      await host.writeFileAtomic(at('IMG_1.JPG'), bytes('x'));
      await host.move(at('IMG_1.JPG'), at('IMG_1.jpg'));
      expect(await names()).toEqual(['IMG_1.jpg']);
      expect(await read('IMG_1.jpg')).toBe('x');
      await host.move(at('IMG_1.jpg'), at('IMG_1.jpg'));
      expect(await read('IMG_1.jpg')).toBe('x');
    });

    test('moves folders, or says it cannot', async () => {
      await host.mkdir(at('one', 'deep'));
      await host.writeFileAtomic(at('one', 'deep', 'file'), bytes('x'));
      if (!host.can.moveFolders) {
        await fails(host.move(at('one'), at('two')), 'unsupported');
        expect(await read('one', 'deep', 'file')).toBe('x');
        return;
      }
      await fails(host.move(at('one'), at('one', 'deep', 'one')), 'invalid');
      await host.move(at('one'), at('two'));
      expect(await names()).toEqual(['two']);
      expect(await read('two', 'deep', 'file')).toBe('x');
    });

    test('copies files and folders without overwriting', async () => {
      await host.mkdir(at('one', 'deep'));
      await host.writeFileAtomic(at('one', 'deep', 'file'), bytes('x'));
      await host.writeFileAtomic(at('b'), bytes('b'));

      await host.copy(at('b'), at('b 2'));
      expect([await read('b'), await read('b 2')]).toEqual(['b', 'b']);
      await fails(host.copy(at('one', 'deep', 'file'), at('b')), 'exists');
      await fails(host.copy(at('b'), at('b'), { replace: true }), 'exists');
      expect(await read('b')).toBe('b');
      await host.copy(at('one', 'deep', 'file'), at('b'), { replace: true });
      expect(await read('b')).toBe('x');

      await fails(host.copy(at('one'), at('one', 'deep', 'one')), 'invalid');
      await host.copy(at('one'), at('two'));
      expect(await read('two', 'deep', 'file')).toBe('x');
      expect(await read('one', 'deep', 'file')).toBe('x');
      await fails(host.copy(at('one'), at('two'), { replace: true }), 'exists');
    });

    test('recycles and restores, or says it cannot', async () => {
      await host.writeFileAtomic(at('a'), bytes('a'));
      await host.writeFileAtomic(at('b'), bytes('b'));
      if (!host.can.recycle) {
        await fails(host.recycle([at('a')]), 'unsupported');
        expect(await read('a')).toBe('a');
        return;
      }
      const { recycled, failed } = await host.recycle([at('a'), at('none'), at('b')]);
      expect(recycled.map((r) => r.path)).toEqual([at('a'), at('b')]);
      expect(failed).toMatchObject([{ path: at('none'), error: { code: 'notFound' } }]);
      expect(await names()).toEqual([]);

      await host.restore(recycled[0].token);
      expect(await read('a')).toBe('a');
      await host.writeFileAtomic(at('b'), bytes('a new b'));
      await fails(host.restore(recycled[1].token), 'exists');
      expect(await read('b')).toBe('a new b');
      await host.restore(recycled[1].token, at('b-1'));
      expect(await read('b-1')).toBe('b');
      await fails(host.restore(recycled[1].token, at('b-2')), 'notFound');
    });

    test('watches a folder, or says it cannot', async () => {
      await host.mkdir(at('sub'));
      await host.writeFileAtomic(at('old'), bytes('1'));
      if (!host.can.watch) {
        await fails(host.watch(folder, () => {}), 'unsupported');
        return;
      }
      const structural = new Set<string>();
      const modified = new Set<string>();
      const stop: Unsubscribe = await host.watch(folder, (change: FileChange) => {
        for (const n of change.structural) structural.add(n);
        for (const n of change.modified) modified.add(n);
      });
      await host.writeFileAtomic(at('old'), bytes('2'));
      await expect.poll(() => modified.has('old') || structural.has('old'), { timeout: 5000 }).toBe(true);
      await host.writeFileAtomic(at('new'), bytes('1'));
      await host.writeFileAtomic(at('.hidden'), bytes('1'));
      await host.writeFileAtomic(at('sub', 'below'), bytes('1'));
      await host.move(at('new'), at('renamed'));
      await expect.poll(() => structural.has('new') && structural.has('renamed'), { timeout: 5000 }).toBe(true);
      const heard = [...structural, ...modified];
      expect(heard).not.toContain('.hidden');
      expect(heard).not.toContain('below');

      stop();
      stop();
      await host.writeFileAtomic(at('later'), bytes('1'));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(structural.has('later')).toBe(false);
    });

    test('has places to start from', async () => {
      const places = await host.places();
      expect(places.length).toBeGreaterThan(0);
      for (const place of places) expect(place.name).not.toBe('');
    });

    test('has a cache folder per kind, or says it cannot', async () => {
      if (!host.can.cache) {
        await fails(host.cacheDir('thumbnails'), 'unsupported');
        return;
      }
      const thumbnails = await host.cacheDir('thumbnails');
      expect(await host.cacheDir('thumbnails')).toBe(thumbnails);
      expect(await host.cacheDir('previews')).not.toBe(thumbnails);
      const file = host.paths.join(thumbnails, 'contract-test');
      await host.writeFileAtomic(file, bytes('x'));
      expect(text(await host.readFile(file))).toBe('x');
      expect((await host.places()).map((p) => p.path)).not.toContain(thumbnails);
    });
  });
}
