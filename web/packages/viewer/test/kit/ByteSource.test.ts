import { expect, test } from 'vitest';
import { MemoryFileHost } from '../../src/host/index.ts';
import { BytesSource, FileSource } from '../../src/kit/index.ts';

const file = Uint8Array.from({ length: 1_000_000 }, (_, i) => (i * 7 + (i >> 8)) & 255);

/** [file] as a source, and the reads that reached it. */
function counted(size = file.length) {
  const reads: [number, number][] = [];
  const source = new FileSource(size, async (start, length) => {
    reads.push([start, length]);
    return file.slice(start, start + length);
  });
  return { source, reads };
}

test('reads the same bytes as memory does, across blocks and past the end', async () => {
  const { source } = counted();
  const memory = new BytesSource(file);
  for (const [offset, length] of [[0, 16], [65_530, 12], [10, 200_000], [100, 400_000], [999_990, 50], [1_000_000, 4], [-1, 4], [5, 0]]) {
    expect(await source.read(offset, length)).toEqual(await memory.read(offset, length));
  }
});

test('small reads close together reach the file once', async () => {
  const { source, reads } = counted();
  for (let at = 0; at < 60_000; at += 1000) await source.read(at, 12);
  await Promise.all([source.read(70_000, 4), source.read(80_000, 4)]);
  expect(reads).toEqual([[0, 65_536], [65_536, 65_536]]);
  // A whole preview is not cut into blocks.
  await source.read(1, 500_000);
  expect(reads.at(-1)).toEqual([1, 500_000]);
});

test('a file that got shorter gives what is left', async () => {
  const { source } = counted(2_000_000);
  expect(await source.read(999_000, 100_000)).toEqual(file.slice(999_000));
});

test('a failed read rejects, and is tried again', async () => {
  let fails = true;
  const source = new FileSource(100, async (start, length) => {
    if (fails) throw new Error('in use');
    return file.slice(start, start + length);
  });
  await expect(source.read(0, 4)).rejects.toThrow('in use');
  fails = false;
  expect(await source.read(0, 4)).toEqual(file.slice(0, 4));
});

test('reads a file of a host', async () => {
  const host = new MemoryFileHost();
  await host.mkdir('/Photos');
  await host.writeFileAtomic('/Photos/a.raw', file);
  const { size } = await host.stat('/Photos/a.raw');
  const source = new FileSource(size!, (start, length) => host.readRange('/Photos/a.raw', start, length));
  expect(await source.read(65_000, 1000)).toEqual(file.slice(65_000, 66_000));
});
