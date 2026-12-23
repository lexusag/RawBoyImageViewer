import { expect, test } from 'vitest';
import { MemoryFileHost } from '../../src/host/index.ts';
import { BrowserPictures } from '../../src/imaging/index.ts';
import { EmbeddedPreviews } from '../../src/kit/index.ts';

/** Four quarters: red, green, blue and white from the top left, as a JPEG with [orientation]. */
async function quarters(width: number, height: number, orientation: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  ['#f00', '#0f0', '#00f', '#fff'].forEach((colour, i) => {
    context.fillStyle = colour;
    context.fillRect((i % 2) * (width / 2), Math.floor(i / 2) * (height / 2), width / 2, height / 2);
  });
  const jpeg = await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer();
  return EmbeddedPreviews.withOrientation(new Uint8Array(jpeg), orientation);
}

function corners(image: ImageBitmap) {
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  const at = (x: number, y: number) => {
    const [r, g, b] = context.getImageData((x * image.width) / 4, (y * image.height) / 4, 1, 1).data;
    return r > 128 && g > 128 ? 'w' : r > 128 ? 'r' : g > 128 ? 'g' : b > 128 ? 'b' : '?';
  };
  return at(1, 1) + at(3, 1) + at(1, 3) + at(3, 3);
}

test('decodes upright, at the size that is needed', async () => {
  const files = new MemoryFileHost();
  await files.writeFileAtomic('/a.jpg', await quarters(400, 200, 6));
  const pictures = new BrowserPictures(files);
  const own = await pictures.decode('/a.jpg', { maxPixels: 100 });
  expect([own.width, own.height, own.fullWidth, own.fullHeight]).toEqual([50, 100, 200, 400]);
  for (const [orientation, expected] of [[undefined, 'brwg'], [1, 'rgbw'], [2, 'grwb'], [3, 'wbgr'], [8, 'gwrb']] as const) {
    const picture = await pictures.decode('/a.jpg', { orientation });
    expect(corners(picture.pixels as ImageBitmap), `${orientation}`).toBe(expected);
    picture.release();
  }
  const crop = { left: 0.5, top: 0, right: 1, bottom: 0.5 };
  const thumbnail = await createImageBitmap(await pictures.makeThumbnail('/a.jpg', 'a', { maxPixels: 100, crop }));
  expect([thumbnail.width, thumbnail.height, corners(thumbnail)]).toEqual([25, 50, 'rrrr']);
  expect(await pictures.cachedThumbnail('a')).not.toBe(null);
  await files.writeFileAtomic('/b.jpg', new Uint8Array(10));
  await expect(pictures.decode('/b.jpg', {})).rejects.toMatchObject({ code: 'unsupported' });
});
