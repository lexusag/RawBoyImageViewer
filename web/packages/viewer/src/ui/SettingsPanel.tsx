import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { SelectionSummary, SlideshowOrder } from '../kit/index.ts';
import type { AppModel } from './AppModel.ts';
import { CACHE_LIMITS, cacheLimitMB, interfaceScale, Keys, UI_SCALES, useSetting } from './settings.ts';
import { Button } from './theme/controls.tsx';
import { installStyles } from './theme/styles.ts';

const INTERVALS = Array.from({ length: SlideshowOrder.maxSeconds }, (_, i) => i + SlideshowOrder.minSeconds);

/** The Viewer's settings, for the app's own settings window or page. [sizesItself]: off where the app sizes the whole page. */
export function SettingsPanel({ app, sizesItself = true }: { app: AppModel; sizesItself?: boolean }) {
  const { settings, pictures } = app.hosts;
  useLayoutEffect(installStyles, []);
  const [, setScale] = useSetting<number>(settings, Keys.uiScale, 1);
  const [openLast, setOpenLast] = useSetting<boolean>(settings, Keys.openLastFolder, true);
  const [wheel, setWheel] = useSetting<string>(settings, Keys.wheel, 'navigate');
  const [autoAdvance, setAutoAdvance] = useSetting<boolean>(settings, Keys.autoAdvance, true);
  const [seconds, setSeconds] = useSetting<number>(settings, Keys.slideshowSeconds, SlideshowOrder.defaultSeconds);
  const [random, setRandom] = useSetting<boolean>(settings, Keys.slideshowRandom, false);
  const [withoutAsking, setWithoutAsking] = useSetting<boolean>(settings, Keys.recycleWithoutAsking, false);
  const [chosenLimit, setLimit] = useSetting<number>(settings, Keys.cacheLimitMB, 0);
  const [cacheSize, setCacheSize] = useState<number | null>(null);
  const measure = () => void pictures.thumbnailCacheSize().then(setCacheSize, () => setCacheSize(null));
  // Again once a new limit was applied.
  useEffect(measure, [pictures, chosenLimit]);
  const clear = async () => {
    app.thumbnails.clear();
    await pictures.clearThumbnailCache().catch(() => {});
    measure();
  };
  return (
    <div className="rbv-root rbv-settings">
      {sizesItself && (
        <Line label="Interface size">
          <select className="rbv-select" value={interfaceScale(settings)} onChange={(e) => setScale(Number(e.target.value))}>
            {UI_SCALES.map((scale) => <option key={scale} value={scale}>{Math.round(scale * 100)}%</option>)}
          </select>
        </Line>
      )}
      <Line label="Open the last folder at launch">
        <input type="checkbox" checked={openLast} onChange={(e) => setOpenLast(e.target.checked)} />
      </Line>
      <Line label="Mouse wheel in the viewer">
        <select className="rbv-select" value={wheel} onChange={(e) => setWheel(e.target.value)}>
          <option value="navigate">Changes photos (zooms once zoomed in)</option>
          <option value="zoom">Zooms</option>
        </select>
      </Line>
      <Line label="Slideshow: seconds per photo">
        <select className="rbv-select" value={SlideshowOrder.clampedSeconds(seconds)} onChange={(e) => setSeconds(Number(e.target.value))}>
          {INTERVALS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Line>
      <Line label="Slideshow in random order">
        <input type="checkbox" checked={random} onChange={(e) => setRandom(e.target.checked)} />
      </Line>
      <Line label="Go to the next photo after rating">
        <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} />
      </Line>
      <Line label="Ask before moving photos to the Recycle Bin">
        <input type="checkbox" checked={!withoutAsking} onChange={(e) => setWithoutAsking(!e.target.checked)} />
      </Line>
      <Line label="Thumbnail cache limit">
        <select className="rbv-select" value={cacheLimitMB(settings)} onChange={(e) => setLimit(Number(e.target.value))}>
          {CACHE_LIMITS.map((limit) => <option key={limit} value={limit}>{SelectionSummary.fileSize(limit * 1_000_000)}</option>)}
        </select>
      </Line>
      <div className="rbv-setting">
        <span className="rbv-fill">Thumbnail cache</span>
        {cacheSize !== null && <span className="rbv-label">{SelectionSummary.fileSize(cacheSize)}</span>}
        <Button onClick={() => void clear()}>Clear</Button>
      </div>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <label className="rbv-setting"><span className="rbv-fill">{label}</span>{children}</label>;
}
