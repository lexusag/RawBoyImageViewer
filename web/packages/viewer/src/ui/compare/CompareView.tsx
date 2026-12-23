import { useLayoutEffect, useRef } from 'react';
import { DesignTokens } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { ratingText, spokenRating } from '../culling/describe.ts';
import { useObserved } from '../Observable.ts';
import { FlashPill } from '../viewer/FlashPill.tsx';
import { PhotoStage } from '../viewer/PhotoStage.ts';
import type { ComparePane } from './ComparePane.ts';

const { md, lg } = DesignTokens.spacing;

/** Compare over the browser, while it is open. */
export function CompareView() {
  return useObserved(useApp().app.compare).isOpen ? <Compare /> : null;
}

function Compare() {
  const app = useObserved(useApp().app);
  const { panes, chosen, flash } = useObserved(app.compare);
  const culling = useObserved(app.culling);
  const { photo } = panes[chosen];
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const before = document.activeElement;
    element.current!.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      ref={element} className="rbv-viewer rbv-compare" tabIndex={-1} role="region" aria-label="Compare" data-fills-screen={app.fillsScreen}
      data-count={panes.length}
    >
      {panes.map((pane, i) => <Pane key={i} pane={pane} isChosen={i === chosen} />)}
      <div className="rbv-spoken" role="status">
        {[photo.id, 'chosen', `${chosen + 1} of ${panes.length}`, spokenRating(culling.rating(photo.id))].filter(Boolean).join(', ')}
      </div>
      {/* Under the names. */}
      <FlashPill flash={flash} style={{ left: '50%', transform: 'translateX(-50%)', top: 48 }} />
    </div>
  );
}

function Pane({ pane, isChosen }: { pane: ComparePane; isChosen: boolean }) {
  const { app, scale } = useApp();
  const { photo, error, isLoading } = useObserved(pane);
  const rating = useObserved(app.culling).rating(photo.id);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const stage = new PhotoStage(canvas.current!, pane, app.hosts.settings, scale);
    return () => stage.dispose();
  }, [app, pane, scale]);
  const stars = ratingText(rating);
  return (
    <div className="rbv-pane" aria-current={isChosen}>
      <canvas key={scale} ref={canvas} role="img" aria-label={[photo.id, spokenRating(rating), isChosen && 'chosen'].filter(Boolean).join(', ')} />
      {error !== null && <div className="rbv-viewer-error" style={{ inset: 0 }}>{error}</div>}
      {isLoading && <div className="rbv-spinner" />}
      <div className="rbv-pill" style={{ left: md, top: md }}>{photo.id}</div>
      {stars !== '' && <div className={`rbv-pill${rating.flag === 'reject' ? ' rbv-rejected' : ''}`} style={{ left: lg, bottom: lg }}>{stars}</div>}
    </div>
  );
}
