import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { DesignTokens, type PanelEdge } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { photoMenu } from '../browser/menus.ts';
import { ratingText, spokenRating } from '../culling/describe.ts';
import { useObserved } from '../Observable.ts';
import { forwardMenu, MenuHost, useMenu } from '../theme/Menu.tsx';
import { ActionPanel } from './ActionPanel.tsx';
import { CropBar, CropOverlay } from './CropOverlay.tsx';
import { installCursors } from './cursors.ts';
import { insets, panelFrame } from './EdgePanels.ts';
import { FilmstripPanel } from './FilmstripPanel.tsx';
import { FlashPill } from './FlashPill.tsx';
import { InfoPanel } from './InfoPanel.tsx';
import { PhotoStage } from './PhotoStage.ts';
import { SlideshowBar } from './SlideshowBar.tsx';

const { lg, xl } = DesignTokens.spacing;

/** The viewer over the browser, while it is open: the photo, and the panels waiting at the edges. */
export function ViewerView() {
  const { app } = useApp();
  return useObserved(app.viewer).isOpen ? <Frame><Viewer /></Frame> : null;
}

/** Covers the browser, or the display; follows the pointer for the panels. Its menus are its own: the browser's are under it. */
function Frame({ children }: { children: ReactNode }) {
  const { app, scale } = useApp();
  const { viewer } = useObserved(app);
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = element.current!;
    const before = document.activeElement;
    root.focus({ preventScroll: true });
    const measure = () => viewer.panels.setSize({ width: root.clientWidth, height: root.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // Ctrl and the wheel over a panel would zoom the page.
    const keepSize = (e: WheelEvent) => e.ctrlKey && e.preventDefault();
    root.addEventListener('wheel', keepSize, { passive: false });
    return () => {
      observer.disconnect();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, [viewer]);
  const onPointer = (e: PointerEvent) => {
    // A finger doesn't hover: it swipes panels in.
    if (e.pointerType === 'touch') return;
    const box = element.current!.getBoundingClientRect();
    viewer.panels.pointerMoved({ x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale });
  };
  return (
    <div
      ref={element} className="rbv-viewer" tabIndex={-1} role="region" aria-label="Viewer" data-fills-screen={app.fillsScreen}
      onPointerMove={onPointer} onPointerEnter={onPointer} onPointerLeave={() => viewer.panels.pointerMoved(null)}
      onContextMenu={(e) => e.target === e.currentTarget && forwardMenu(e, e.currentTarget.querySelector('canvas'))}
    >
      <MenuHost scale={scale}>{children}</MenuHost>
    </div>
  );
}

function Viewer() {
  const { app, scale } = useApp();
  const viewer = useObserved(app.viewer);
  const panels = useObserved(viewer.panels);
  const rating = useObserved(app.culling).rating(viewer.current?.id ?? '');
  const openMenu = useMenu();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [isOverBand, setOverBand] = useState(false);
  useLayoutEffect(() => {
    installCursors(canvas.current!);
    const stage = new PhotoStage(canvas.current!, app.viewer, app.hosts.settings, scale);
    stage.onBand = setOverBand;
    return () => stage.dispose();
  }, [app, scale]);

  const { photos, index, current, error, flash, isLoading, cropTool, slideshow } = viewer;
  const { left, right, top } = insets(panels.reserved);
  const position = `${index + 1} / ${photos.length}`;
  const stars = ratingText(rating);
  const spoken = [current?.id, `${index + 1} of ${photos.length}`, spokenRating(rating)].filter(Boolean).join(', ');
  const middle: CSSProperties = { left: `calc(50% + ${(left - right) / 2}px)`, transform: 'translateX(-50%)' };
  return (
    <>
      <canvas
        // A canvas keeps its context: another interface size starts with a new one.
        key={scale} ref={canvas} role="img" aria-label={spoken}
        onContextMenu={(e) => current && !cropTool && openMenu(e, [
          ...photoMenu(app, current).slice(1), null, { label: 'Back to Browser', run: () => viewer.close() },
        ])}
      />
      <div className="rbv-spoken" role="status">{slideshow.isRunning ? '' : spoken}</div>
      {error !== null && <div role="alert" className="rbv-viewer-error" style={{ left, right, top, bottom: 0 }}>{error}</div>}
      {cropTool && <CropOverlay tool={cropTool} />}
      {isLoading && <div className="rbv-spinner" />}
      {stars !== '' && !cropTool && (
        <div className={`rbv-pill${rating.flag === 'reject' ? ' rbv-rejected' : ''}`} style={{ left: left + lg, bottom: lg }}>{stars}</div>
      )}
      <div className="rbv-pill" data-shown={isOverBand && !cropTool && !slideshow.isRunning} style={{ ...middle, bottom: lg }}>{[position, stars].filter(Boolean).join('  ·  ')}</div>
      <EdgePanel edge="top" label="Filmstrip"><FilmstripPanel /></EdgePanel>
      <EdgePanel edge="left" label="Actions"><ActionPanel /></EdgePanel>
      <EdgePanel edge="right" label="Details"><InfoPanel /></EdgePanel>
      {cropTool && <div className="rbv-tool-dock"><CropBar tool={cropTool} /></div>}
      {slideshow.isRunning && <div className="rbv-tool-dock"><SlideshowBar /></div>}
      <FlashPill flash={flash} style={{ ...middle, top: xl }} />
    </>
  );
}

/** The frame of [edge]'s panel, which slides in and out; what is in it is only there while it shows. */
function EdgePanel({ edge, label, children }: { edge: PanelEdge; label: string; children: ReactNode }) {
  const panels = useObserved(useApp().app.viewer.panels);
  const isShown = panels.visible.has(edge);
  const [isFilled, setFilled] = useState(isShown);
  if (isShown && !isFilled) setFilled(true);
  useEffect(() => {
    if (isShown) return;
    const timer = setTimeout(() => setFilled(false), 200);
    return () => clearTimeout(timer);
  }, [isShown]);
  const { x, y, width, height } = panelFrame(edge, panels.size, panels.reserved);
  return (
    <section
      className="rbv-panel" data-edge={edge} data-shown={isShown} aria-label={label} style={{ left: x, top: y, width, height }}
      // The keys stay the photo's: Space would press the button again.
      onMouseDown={(e) => (e.target as Element).closest('dl') || e.preventDefault()}
    >
      {isFilled && children}
    </section>
  );
}
