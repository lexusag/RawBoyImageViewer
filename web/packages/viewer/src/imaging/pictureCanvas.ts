import type { Picture } from './Pictures.ts';

/** [pixels] as something a canvas draws. */
export async function drawable({ pixels, width, height }: Pick<Picture, 'pixels' | 'width' | 'height'>): Promise<ImageBitmap> {
  if (!(pixels instanceof Uint8Array)) return createImageBitmap(pixels);
  const data = new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, width * height * 4), width, height);
  return createImageBitmap(data);
}

/** [canvas] as a JPEG. */
export async function jpegOf(canvas: OffscreenCanvas, quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Uint8Array(await blob.arrayBuffer());
}
