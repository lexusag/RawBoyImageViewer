import { CollageLayout } from '../kit/index.ts';
import { jpegOf } from './pictureCanvas.ts';

type Context = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Draws [layout] at [scale]: its colour, then each photo filling its frame, cut off at the edges, the last one on top. A photo
 * without a picture in [images] leaves its frame empty.
 */
export function drawCollage(context: Context, layout: CollageLayout, images: ReadonlyMap<string, ImageBitmap>, scale = 1): void {
  context.save();
  context.scale(scale, scale);
  context.fillStyle = layout.background;
  context.fillRect(0, 0, layout.canvas.width, layout.canvas.height);
  context.imageSmoothingQuality = 'high';
  for (const { id, frame, focus } of layout.items) {
    const image = images.get(id);
    if (!image) continue;
    const drawn = CollageLayout.drawnFrame(layout, frame);
    const { x, y, width, height } = CollageLayout.coverRect(image, drawn, focus);
    context.save();
    context.beginPath();
    context.rect(drawn.x, drawn.y, drawn.width, drawn.height);
    context.clip();
    context.drawImage(image, x, y, width, height);
    context.restore();
  }
  context.restore();
}

/** [layout] at its own size as a JPEG. */
export function collageJpeg(layout: CollageLayout, images: ReadonlyMap<string, ImageBitmap>, quality: number): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(layout.canvas.width, layout.canvas.height);
  drawCollage(canvas.getContext('2d', { alpha: false })!, layout, images);
  return jpegOf(canvas, quality);
}
