import { useEffect, useRef, useState } from 'react';
import type { Size2D } from '../../kit/index.ts';
import type { LoadedImage } from '../../imaging/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { dateText, kindText, sizeText } from './describe.ts';

/** The selection has to rest this long, so that arrow keys stay fast. */
const SETTLE_MS = 120;

type Loaded = { id: string; size: Size2D } | { id: string; error: string };

/** The photo at the anchor, large, with its name, date and size. */
export function PreviewPane({ width }: { width: number }) {
  const { app } = useApp();
  const photo = useObserved(app.browser).current;
  const orientation = useObserved(app.sidecars).orientation(photo?.id ?? '');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { id, path, modified, onlineOnly, type } = photo ?? {};
  const isPicture = id !== undefined && !onlineOnly && type !== 'video';

  useEffect(() => {
    if (!isPicture || path === undefined) return;
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const image = await app.images.image(path, 'preview', orientation);
        try {
          if (!gone && canvas.current) draw(image, canvas.current);
          if (!gone) setLoaded({ id, size: image.fullSize });
        } finally {
          image.release();
        }
      } catch (e) {
        if (!gone) setLoaded({ id, error: e instanceof Error ? e.message : String(e) });
      }
    }, SETTLE_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [app, isPicture, id, path, modified, orientation]);

  const now = loaded && loaded.id === id ? loaded : null;
  const hint = !photo ? 'Select a photo'
    : onlineOnly ? 'Only in the cloud: opening it downloads it'
      : type === 'video' ? 'Videos have no preview'
        : now && 'error' in now ? now.error : null;
  return (
    <div className="rbv-preview rbv-column" style={{ width }}>
      <div className="rbv-preview-photo rbv-fill">
        {hint && <span className="rbv-label">{hint}</span>}
        <canvas ref={canvas} role="img" aria-label={photo?.id} style={{ display: now && 'size' in now && isPicture ? undefined : 'none' }} />
      </div>
      {photo && (
        <div className="rbv-preview-facts">
          <div className="rbv-ellipsis">{photo.id}</div>
          <div className="rbv-label rbv-ellipsis">{[kindText(photo), dateText(photo.date), sizeText(photo)].filter(Boolean).join(' · ')}</div>
          {now && 'size' in now && <div className="rbv-label">{dimensions(now.size)}</div>}
        </div>
      )}
    </div>
  );
}

/** "6000 × 4000 · 24.0 MP" */
export const dimensions = ({ width, height }: Size2D) => `${width} × ${height} · ${((width * height) / 1e6).toFixed(1)} MP`;

/** Shown larger than this, the pane would be the viewer. */
const LONG_EDGE = 1600;

function draw({ pixels, width, height }: LoadedImage, canvas: HTMLCanvasElement): void {
  const scale = Math.min(1, LONG_EDGE / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(pixels instanceof ImageBitmap ? pixels : canvasOf(pixels, width, height), 0, 0, canvas.width, canvas.height);
}

/** `ImageData` takes no memory shared with the app, so the pixels are copied into its own. */
function canvasOf(pixels: Uint8Array, width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const data = new ImageData(width, height);
  data.data.set(pixels);
  canvas.getContext('2d')!.putImageData(data, 0, 0);
  return canvas;
}
