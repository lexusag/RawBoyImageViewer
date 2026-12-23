import { useRef, type PointerEvent } from 'react';
import { CropAspect, CropMath, CropRect, type CropHandle, type Point2D } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button, IconButton, Segmented } from '../theme/controls.tsx';
import type { CropTool } from './CropTool.ts';

/** How near a corner or an edge takes hold of it, in the interface's pixels: a finger is wider than a pointer. */
const REACH = { mouse: 14, touch: 24 };
const ASPECTS: readonly CropAspect[] = ['free', 'original', '1:1', '5:4', '4:3', '3:2', '16:9'];
const CURSORS: Record<CropHandle, string> = {
  move: 'move', left: 'ew-resize', right: 'ew-resize', top: 'ns-resize', bottom: 'ns-resize',
  topLeft: 'nwse-resize', bottomRight: 'nwse-resize', topRight: 'nesw-resize', bottomLeft: 'nesw-resize',
};

/** The crop over the whole photo: its corners and edges resize it, inside it moves. What it leaves out is darkened. */
export function CropOverlay({ tool }: { tool: CropTool }) {
  const { app: { viewer }, scale } = useApp();
  useObserved(viewer);
  const { crop } = useObserved(tool);
  const drag = useRef<{ handle: CropHandle; from: Point2D; crop: CropRect } | null>(null);
  const place = viewer.zoom.place;
  // Turned, but the turned photo isn't there yet.
  if (!place || !viewer.showsToolsTurn) return null;
  const [left, top, width, height] = [place.x / scale, place.y / scale, place.width / scale, place.height / scale];
  const [x, y] = [left + crop.left * width, top + crop.top * height];
  const [w, h] = [CropRect.width(crop) * width, CropRect.height(crop) * height];

  /** Where the pointer is on the photo, in fractions of it. */
  const at = (e: PointerEvent<SVGSVGElement>): Point2D => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / scale - left) / width, y: ((e.clientY - box.top) / scale - top) / height };
  };
  const handleAt = (e: PointerEvent<SVGSVGElement>) => {
    const reach = e.pointerType === 'touch' ? REACH.touch : REACH.mouse;
    return CropMath.handle(crop, at(e), { x: reach / width, y: reach / height });
  };
  const arm = Math.min(20, w / 3, h / 3);
  const corners = [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]
    .map(([cx, cy, sx, sy]) => `M${cx + sx * arm} ${cy}H${cx}V${cy + sy * arm}`).join('');
  const thirds = [1, 2].map((k) => `M${x + (w * k) / 3} ${y}v${h}M${x} ${y + (h * k) / 3}h${w}`).join('');
  return (
    <svg
      className="rbv-crop" role="img" aria-label="Crop"
      onPointerDown={(e) => {
        const handle = e.button === 0 ? handleAt(e) : null;
        if (!handle) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { handle, from: at(e), crop };
      }}
      onPointerMove={(e) => {
        const { current } = drag;
        if (!current) {
          const handle = handleAt(e);
          e.currentTarget.style.cursor = handle ? CURSORS[handle] : '';
          return;
        }
        const now = at(e);
        tool.drag(current.crop, current.handle, { x: now.x - current.from.x, y: now.y - current.from.y });
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <path className="rbv-crop-outside" fillRule="evenodd" d={`M${left} ${top}h${width}v${height}h${-width}zM${x} ${y}h${w}v${h}h${-w}z`} />
      <path className="rbv-crop-thirds" d={thirds} />
      <rect x={x} y={y} width={w} height={h} />
      <path className="rbv-crop-corners" d={corners} />
    </svg>
  );
}

/** Under the photo while it is cropped: the shape, turning, and what becomes of it. */
export function CropBar({ tool }: { tool: CropTool }) {
  const { viewer, actions } = useApp().app;
  const { aspect, portrait } = useObserved(tool);
  const hasSides = aspect !== 'free' && aspect !== '1:1';
  return (
    <div className="rbv-tool-bar" role="toolbar" aria-label="Crop" onMouseDown={(e) => e.preventDefault()}>
      <Segmented
        label="Aspect ratio" options={ASPECTS.map((a) => [a, CropAspect.label(a, portrait)] as const)} value={aspect}
        onChange={(to) => tool.setAspect(to)}
      />
      <IconButton
        icon={portrait ? 'portrait' : 'landscape'} label={portrait ? 'Portrait: switch to landscape' : 'Landscape: switch to portrait'}
        disabled={!hasSides} onClick={() => tool.setPortrait(!portrait)}
      />
      <IconButton icon="rotateLeft" label="Rotate left ([)" onClick={() => tool.turn(false)} />
      <IconButton icon="rotateRight" label="Rotate right (])" onClick={() => tool.turn(true)} />
      <Button onClick={() => tool.reset()}>Reset</Button>
      {actions.canExport && (
        <>
          <Button title="A JPEG with _crop in its name, beside the photo. The photo stays as it is" onClick={() => viewer.exportCrop(true)}>Save copy</Button>
          <Button onClick={() => viewer.exportCrop(false)}>Export…</Button>
        </>
      )}
      <Button title="Esc" onClick={() => viewer.cancelCrop()}>Cancel</Button>
      <Button primary title="Enter" onClick={() => void viewer.finishCrop()}>Done</Button>
    </div>
  );
}
