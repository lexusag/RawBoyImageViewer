import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { DesignTokens, type PanelEdge, type Rating } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { photoMenu } from '../browser/menus.ts';
import { spokenRating } from '../browser/pictures.tsx';
import { useObserved } from '../Observable.ts';
import { MenuHost, useMenu } from '../theme/Menu.tsx';
import { ActionPanel } from './ActionPanel.tsx';
import { installCursors } from './cursors.ts';
import { insets, panelFrame } from './EdgePanels.ts';
import { FilmstripPanel } from './FilmstripPanel.tsx';
import { InfoPanel } from './InfoPanel.tsx';
import { PhotoStage } from './PhotoStage.ts';
import type { Flash } from './ViewerSession.ts';

const { lg, xl } = DesignTokens.spacing;

/** The viewer over the browser, while it is open: the photo, and the panels waiting at the edges. */
export function ViewerView() {
  const { app } = useApp();
  return useObserved(app.viewer).isOpen ? <Frame><Viewer /></Frame> : null;
}

/** Covers the browser, or the display; follows the pointer for the panels. Its menus are its own: the browser's are under it. */
function Frame({ children }: { children: ReactNode }) {
  const { app: { viewer }, scale } = useApp();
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
      ref={element} className="rbv-viewer" tabIndex={-1} role="region" aria-label="Viewer" data-fills-screen={viewer.fillsScreen}
      onPointerMove={onPointer} onPointerEnter={onPointer} onPointerLeave={() => viewer.panels.pointerMoved(null)}
    >
      <MenuHost scale={scale}>{children}</MenuHost>
    </div>
  );
}

function Viewer() {
  const { app, scale } = useApp();
  const viewer = useObserved(app.viewer);
  const panels = useObserved(viewer.panels);
  const rating = useObserved(app.sidecars).rating(viewer.current?.id ?? '');
  const openMenu = useMenu();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [isOverBand, setOverBand] = useState(false);
  useLayoutEffect(() => {
    installCursors(canvas.current!);
    const stage = new PhotoStage(canvas.current!, app, scale);
    stage.onBand = setOverBand;
    return () => stage.dispose();
  }, [app, scale]);

  const { photos, index, current, error, flash, isLoading } = viewer;
  const { left, right, top } = insets(panels.reserved);
  const position = `${index + 1} / ${photos.length}`;
  const stars = ratingText(rating);
  const middle: CSSProperties = { left: `calc(50% + ${(left - right) / 2}px)`, transform: 'translateX(-50%)' };
  return (
    <>
      <canvas
        // A canvas keeps its context: another interface size starts with a new one.
        key={scale} ref={canvas} role="img" aria-label={[current?.id, `${index + 1} of ${photos.length}`, spokenRating(rating)].filter(Boolean).join(', ')}
        onContextMenu={(e) => current && openMenu(e, [
          ...photoMenu(app, current).slice(1), null, { label: 'Back to Browser', run: () => viewer.close() },
        ])}
      />
      {error !== null && <div className="rbv-viewer-error" style={{ left, right, top, bottom: 0 }}>{error}</div>}
      {isLoading && <div className="rbv-spinner" />}
      {stars !== '' && (
        <div className={`rbv-pill${rating.flag === 'reject' ? ' rbv-rejected' : ''}`} style={{ left: left + lg, bottom: lg }}>{stars}</div>
      )}
      <div className="rbv-pill" data-shown={isOverBand} style={{ ...middle, bottom: lg }}>{[position, stars].filter(Boolean).join('  ·  ')}</div>
      <EdgePanel edge="top" label="Filmstrip"><FilmstripPanel /></EdgePanel>
      <EdgePanel edge="left" label="Actions"><ActionPanel /></EdgePanel>
      <EdgePanel edge="right" label="Details"><InfoPanel /></EdgePanel>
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

function FlashPill({ flash: { id, text }, style }: { flash: Flash; style: CSSProperties }) {
  const [gone, setGone] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setGone(id), 900 + text.length * 30);
    return () => clearTimeout(timer);
  }, [id, text]);
  return <div className="rbv-pill" role="status" data-shown={text !== '' && gone !== id} style={style}>{text}</div>;
}

/** "★★★", "★★ · Pick", "Rejected", or "" when unrated. */
export function ratingText({ stars, flag }: Rating): string {
  if (flag === 'reject') return 'Rejected';
  return ['★'.repeat(stars), flag === 'pick' ? 'Pick' : ''].filter(Boolean).join(' · ');
}
