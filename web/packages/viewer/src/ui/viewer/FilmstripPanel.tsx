import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { PhotoThumbnail, RatingBadge, type PhotoLooks } from '../browser/pictures.tsx';
import { spokenRating } from '../culling/describe.ts';
import { useObserved } from '../Observable.ts';
import { PanelHead } from './PanelHead.tsx';

const CELL = 96;
const STEP = CELL + 6;
const PADDING = 8;
/** Cells kept on either side of those in view. */
const SPARE = 4;
/** How far a turn of the wheel goes, compared with a page. */
const WHEEL = 2;

/** Top edge: where the photo is (each folder of the path opens it) and the photos around it. */
export function FilmstripPanel() {
  const { app } = useApp();
  const { photos, index, current } = useObserved(app.viewer);
  const { paths } = app.hosts.files;
  const crumbs: string[] = [];
  for (let at = current && paths.parent(current.path); at !== null; at = paths.parent(at)) crumbs.unshift(at);
  return (
    <>
      <PanelHead edge="top">
        <nav className="rbv-crumbs" aria-label="Folder">
          {crumbs.flatMap((path, i) => {
            const name = paths.name(path) || path;
            const isLast = i === crumbs.length - 1;
            const crumb = isLast
              ? <span key={path} aria-current="location">{name}</span>
              : <button key={path} type="button" title={`Open ${name}`} onClick={() => void app.browse(path)}>{name}</button>;
            return i === 0 ? [crumb] : [<span key={`${path} before`} aria-hidden>›</span>, crumb];
          })}
        </nav>
        <span className="rbv-fill" />
        <span className="rbv-label" style={{ flex: 'none' }}>{index + 1} / {photos.length}</span>
      </PanelHead>
      <Strip photos={photos} index={index} />
    </>
  );
}

function Strip({ photos, index }: { photos: readonly BrowsePhoto[]; index: number }) {
  const { app } = useApp();
  const culling = useObserved(app.culling);
  const element = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, width: 0 });
  const measure = () => {
    const { scrollLeft: left, clientWidth: width } = element.current!;
    setView((old) => (old.left === left && old.width === width ? old : { left, width }));
  };
  useLayoutEffect(() => {
    const strip = element.current!;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    // A wheel turns down, the strip goes sideways.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaX + e.deltaY * WHEEL;
    };
    strip.addEventListener('wheel', onWheel, { passive: false });
    return () => observer.disconnect();
  }, []);

  // The current photo in the middle: at once when the strip appears or it is far, else gliding there.
  const isFirst = useRef(true);
  useLayoutEffect(() => {
    const strip = element.current!;
    const left = PADDING + index * STEP + CELL / 2 - strip.clientWidth / 2;
    const isNear = Math.abs(left - strip.scrollLeft) < strip.clientWidth && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({ left, behavior: isNear && !isFirst.current ? 'smooth' : 'instant' });
    isFirst.current = false;
    measure();
  }, [index, photos]);
  useEffect(() => () => void (isFirst.current = true), []);

  const first = Math.max(0, Math.floor((view.left - PADDING) / STEP) - SPARE);
  const last = Math.min(photos.length, Math.ceil((view.left + view.width) / STEP) + SPARE);
  return (
    <div ref={element} className="rbv-filmstrip" onScroll={measure} role="listbox" aria-orientation="horizontal" aria-label="Photos">
      <div style={{ width: 2 * PADDING + photos.length * STEP - (STEP - CELL), marginTop: 7 }}>
        {photos.slice(first, last).map((photo, i) => {
          const at = first + i;
          return (
            <div
              key={photo.id} className={`rbv-picture${culling.rating(photo.id).flag === 'reject' ? ' rbv-rejected' : ''}`} role="option"
              aria-selected={at === index} aria-setsize={photos.length} aria-posinset={at + 1} title={photo.id}
              aria-label={[photo.id, spokenRating(culling.rating(photo.id))].filter(Boolean).join(', ')} style={{ left: PADDING + at * STEP }}
              onClick={() => app.viewer.handle({ kind: 'go', to: at })}
            >
              <Cell
                photo={photo} rating={culling.rating(photo.id)} orientation={culling.orientation(photo.id)} crop={culling.crop(photo.id)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const Cell = memo(function Cell({ photo, rating, orientation, crop }: { photo: BrowsePhoto } & PhotoLooks) {
  return (
    <>
      <PhotoThumbnail photo={photo} orientation={orientation} crop={crop} />
      <div className="rbv-badges rbv-start"><RatingBadge rating={rating} /></div>
      {photo.type === 'raw' && <div className="rbv-badges"><span className="rbv-badge">RAW</span></div>}
    </>
  );
});
