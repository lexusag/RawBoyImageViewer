import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { drawCollage } from '../../imaging/index.ts';
import {
  CollageCanvas, CollageHandle, CollageItem, CollageLayout, DesignTokens, SelectionSummary, type Point2D, type Rect2D,
} from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button } from '../theme/controls.tsx';
import { Dialog } from '../theme/Dialog.tsx';
import { CollageModel } from './CollageModel.ts';
import type { ExportRequest } from './ExportPlan.ts';

const { colour } = DesignTokens;
const SWATCHES = [
  ['White', '#ffffff'], ['Paper', colour.paperWhite], ['Grey', '#808080'], ['Ink', colour.inkBlack], ['Black', '#000000'],
  ['Amber', colour.safelightAmber],
] as const;
/** How near a handle takes hold of it, in the interface's pixels. */
const HANDLE_REACH = 9;
const CUSTOM = 'Custom';

/** Makes a collage: photos are dragged and resized on a canvas of the chosen size, and saved as a JPEG. */
export function CollageDialog({ photos, folder, onClose }: { photos: ExportRequest['photos']; folder: string; onClose: () => void }) {
  const { app } = useApp();
  const [model, setModel] = useState<CollageModel | null>(null);
  useEffect(() => {
    const made = new CollageModel(app.hosts, photos, folder);
    setModel(made);
    void made.load();
    return () => made.dispose();
  }, [app, photos, folder]);
  return model && <Collage model={model} onClose={onClose} />;
}

function Collage({ model, onClose }: { model: CollageModel; onClose: () => void }) {
  const { app } = useApp();
  const { layout, isLoading, isSaving, error, destination } = useObserved(model);
  const save = async () => {
    const path = await model.save();
    if (path === null) return;
    onClose();
    app.actions.collageSaved(path);
  };
  return (
    <Dialog
      title={`Collage of ${layout.items.length || '…'} photos`} width={940} action={isSaving ? 'Saving…' : 'Save JPEG'}
      isReady={!isLoading && !isSaving && layout.items.length > 0} onAction={() => void save()} onCancel={onClose}
      footer={error === null ? `Saves to ${destination}` : <span className="rbv-reject" role="alert">{error}</span>}
    >
      <div className="rbv-collage">
        <Canvas model={model} />
        <Controls model={model} />
      </div>
    </Dialog>
  );
}

/** What is dragged, as it was when the drag began. */
interface Drag {
  readonly from: Point2D;
  readonly item: CollageItem;
  readonly handle: CollageHandle | null;
  /** The picture moves inside its frame, and not the frame. */
  readonly pans: boolean;
}

function Canvas({ model }: { model: CollageModel }) {
  const { scale: interfaceSize } = useApp();
  const { layout, images, selected, isLoading } = useObserved(model);
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const measure = () => setRoom({ width: area.current!.clientWidth, height: area.current!.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  /** How many of the interface's pixels one of the collage's is. */
  const scale = Math.min(room.width / layout.canvas.width, room.height / layout.canvas.height);
  const [width, height] = [layout.canvas.width * scale, layout.canvas.height * scale];
  useLayoutEffect(() => {
    const element = canvas.current!;
    const dense = interfaceSize * devicePixelRatio;
    element.width = Math.max(1, Math.round(width * dense));
    element.height = Math.max(1, Math.round(height * dense));
    drawCollage(element.getContext('2d', { alpha: false })!, layout, images, scale * dense);
  }, [layout, images, isLoading, width, height, scale, interfaceSize]);

  const at = (e: PointerEvent): Point2D => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / interfaceSize / scale, y: (e.clientY - box.top) / interfaceSize / scale };
  };
  const press = (e: PointerEvent<HTMLElement>) => {
    if (isLoading || e.button !== 0) return;
    const from = at(e);
    const hit = CollageLayout.hit(layout, from, { selected, handleRadius: HANDLE_REACH / scale });
    model.select(hit?.id ?? null);
    if (!hit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit.kind === 'body') model.setLayout(CollageLayout.bringToFront(layout, hit.id));
    drag.current = {
      from, item: CollageLayout.item(layout, hit.id)!, handle: hit.kind === 'handle' ? hit.handle : null, pans: hit.kind === 'body' && e.altKey,
    };
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const { from, item: { id, frame, focus }, handle, pans } = drag.current;
    const now = at(e);
    const by = { dx: now.x - from.x, dy: now.y - from.y };
    if (pans) {
      model.setItem(id, { focus: CollageLayout.panned(focus, { image: images.get(id)!, frame: CollageLayout.drawnFrame(layout, frame), ...by }) });
    } else if (handle) model.setItem(id, { frame: CollageLayout.resized(layout, frame, { handle, ...by, excluding: id }) });
    else model.setItem(id, { frame: CollageLayout.moved(layout, frame, { ...by, excluding: id }) });
  };
  const end = () => (drag.current = null);
  const frame = selected === null ? undefined : CollageLayout.item(layout, selected)?.frame;
  return (
    <div ref={area} className="rbv-collage-area">
      <div style={{ position: 'relative', width, height }} onPointerDown={press} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <canvas ref={canvas} role="img" aria-label="Collage" style={{ width, height }} />
        {frame && <Handles frame={frame} scale={scale} />}
      </div>
      {isLoading && <div className="rbv-spinner" />}
    </div>
  );
}

function Handles({ frame, scale }: { frame: Rect2D; scale: number }) {
  return (
    <svg>
      <rect x={frame.x * scale} y={frame.y * scale} width={frame.width * scale} height={frame.height * scale} />
      {CollageHandle.allCases.map((handle) => {
        const { x, y } = CollageHandle.point(handle, frame);
        return <circle key={handle} cx={x * scale} cy={y * scale} r={5} />;
      })}
    </svg>
  );
}

function Controls({ model }: { model: CollageModel }) {
  const { layout, quality, bytes, selected } = useObserved(model);
  const { canvas, gap, background } = layout;
  const preset = CollageCanvas.presetName(canvas);
  const retarget = (to: CollageCanvas) => model.setLayout(CollageLayout.retarget(layout, to));
  const percent = Math.round(quality * 100);
  return (
    <div className="rbv-collage-controls">
      <Group title="Size">
        <select
          className="rbv-select" aria-label="Size" value={preset ?? CUSTOM}
          onChange={(e) => {
            const chosen = CollageCanvas.presets.find((p) => p.name === e.target.value);
            if (chosen) retarget(chosen.canvas);
          }}
        >
          {CollageCanvas.presets.map(({ name, canvas: { width, height } }) => <option key={name} value={name}>{name} · {width} × {height}</option>)}
          <option disabled={preset !== null}>{CUSTOM}</option>
        </select>
        <div className="rbv-row rbv-tight">
          <Side label="Width" value={canvas.width} onChange={(width) => retarget(CollageCanvas.of(width, canvas.height))} />
          <span>×</span>
          <Side label="Height" value={canvas.height} onChange={(height) => retarget(CollageCanvas.of(canvas.width, height))} />
          <span className="rbv-label">px</span>
        </div>
      </Group>
      <Group title="Frame colour">
        <div className="rbv-row rbv-tight">
          {SWATCHES.map(([name, hex]) => (
            <button
              key={name} type="button" className="rbv-swatch" title={name} aria-label={name} aria-pressed={background === hex.toLowerCase()}
              style={{ background: hex }} onClick={() => model.setLayout({ ...layout, background: hex.toLowerCase() })}
            />
          ))}
          <input
            type="color" className="rbv-swatch" title="Custom colour" aria-label="Custom colour" value={background}
            onChange={(e) => model.setLayout({ ...layout, background: e.target.value })}
          />
        </div>
      </Group>
      <Group title={`Gap · ${gap} px`}>
        <input
          type="range" className="rbv-slider" aria-label="Gap" min={0} max={120} step={2} value={gap}
          onChange={(e) => model.setLayout({ ...layout, gap: e.target.valueAsNumber })}
        />
      </Group>
      <Group title={`JPEG quality · ${percent}${bytes === null ? '' : ` · ~${SelectionSummary.fileSize(bytes)}`}`}>
        <input
          type="range" className="rbv-slider" aria-label="JPEG quality" min={50} max={100} value={percent}
          onChange={(e) => model.setQuality(e.target.valueAsNumber / 100)}
        />
      </Group>
      <Group title="Photos">
        <Button title="Puts every photo back in an even grid" onClick={() => model.arrange()}>Tile again</Button>
        {selected === null ? (
          <p className="rbv-label">
            Drag a photo to move it; select it to resize by its handles. Edges snap to the canvas and to other photos. Hold Alt and drag to move
            the picture inside its frame.
          </p>
        ) : (
          <>
            <div className="rbv-label rbv-ellipsis" title={selected}>{selected}</div>
            <Button title="Shows the middle of the photo in its frame again" onClick={() => model.setItem(selected, { focus: CollageItem.centred })}>
              Centre picture
            </Button>
            <Button onClick={() => model.remove(selected)}>Remove from collage</Button>
          </>
        )}
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="rbv-heading">{title}</h2>{children}</section>;
}

/** A side in pixels, taken when it is finished: half-typed numbers would squash the photos. */
function Side({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const finish = () => {
    const typed = Number.parseInt(text ?? '', 10);
    if (typed > 0) onChange(typed);
    setText(null);
  };
  return (
    <input
      type="text" inputMode="numeric" className="rbv-field-text" style={{ width: 72 }} aria-label={label} value={text ?? value}
      onChange={(e) => setText(e.target.value)} onBlur={finish}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || text === null) return;
        e.preventDefault();
        finish();
      }}
    />
  );
}
