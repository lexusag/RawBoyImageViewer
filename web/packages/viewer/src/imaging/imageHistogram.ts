import { Histogram } from '../kit/index.ts';
import type { LoadedImage } from './LoadedImage.ts';

/** RawBoy measures a 512 px copy too: enough for the shape, quick to count. */
const HISTOGRAM_SIZE = 512;

/** [image]'s histogram, counted on a copy without smoothing, so that a clipped pixel stays clipped. */
export function imageHistogram({ pixels, width, height }: LoadedImage): Histogram {
  const scale = Math.min(1, HISTOGRAM_SIZE / Math.max(width, height));
  const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  if (!(pixels instanceof Uint8Array)) {
    const context = new OffscreenCanvas(size.width, size.height).getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingEnabled = false;
    context.drawImage(pixels, 0, 0, size.width, size.height);
    return Histogram.of({ ...size, data: context.getImageData(0, 0, size.width, size.height).data });
  }
  const data = new Uint8Array(size.width * size.height * 4);
  let to = 0;
  for (let y = 0; y < size.height; y++) {
    const row = Math.floor(((y + 0.5) * height) / size.height) * width;
    for (let x = 0; x < size.width; x++) {
      const from = (row + Math.floor(((x + 0.5) * width) / size.width)) * 4;
      for (let c = 0; c < 4; c++) data[to++] = pixels[from + c];
    }
  }
  return Histogram.of({ ...size, data });
}
