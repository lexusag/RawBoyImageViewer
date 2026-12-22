import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { CaptureDate, EmbeddedPreviews, FileSource, PhotoFileType } from '../../src/kit/index.ts';

// Real raws, when the folder RAWBOY_SAMPLES names exists (never in CI): every raw has a date; the previews found are printed.
const folder = process.env.RAWBOY_SAMPLES;

test.runIf(folder)('every raw has a date', { timeout: 60_000 }, async () => {
  const names = (await readdir(folder!)).filter((name) => PhotoFileType.of(name) === 'raw');
  expect(names).not.toEqual([]);
  for (const name of names) {
    const file = await open(join(folder!, name));
    const source = new FileSource((await file.stat()).size, async (start, length) => {
      const { buffer, bytesRead } = await file.read(new Uint8Array(length), 0, length, start);
      return buffer.subarray(0, bytesRead);
    });
    const started = performance.now();
    const preview = await EmbeddedPreviews.find(source);
    const date = await CaptureDate.find(source);
    const size = preview ? `${preview.width}×${preview.height} o${preview.rawOrientation}/${preview.jpegOrientation}` : 'none';
    console.log(`${name}: preview ${size}, date ${date ?? 'none'}, ${Math.round(performance.now() - started)} ms`);
    await file.close();
    expect(date, name).not.toBeNull();
  }
});
