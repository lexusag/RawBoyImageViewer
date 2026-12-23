import { EdgeZones, PanelEdge, type Point2D, type Rect2D, type Size2D } from '../../kit/index.ts';
import type { SettingsStore } from '../../host/index.ts';
import { Observable } from '../Observable.ts';
import { Keys } from '../settings.ts';

const MARGIN = 12;
const SIDE_WIDTH = { left: 280, right: 320 };
const TOP_HEIGHT = 136;

/** The room pinned panels take from the photo. */
export function insets(reserved: ReadonlySet<PanelEdge>): Record<PanelEdge, number> {
  const taken = (edge: PanelEdge, size: number) => (reserved.has(edge) ? MARGIN + size + MARGIN : 0);
  return { left: taken('left', SIDE_WIDTH.left), right: taken('right', SIDE_WIDTH.right), top: taken('top', TOP_HEIGHT) };
}

/** Where [edge]'s panel is in a viewer of [size]: the top one between pinned side panels, which it never covers. */
export function panelFrame(edge: PanelEdge, size: Size2D, reserved: ReadonlySet<PanelEdge>): Rect2D {
  const height = size.height - 2 * MARGIN;
  if (edge === 'left') return { x: MARGIN, y: MARGIN, width: SIDE_WIDTH.left, height };
  if (edge === 'right') return { x: size.width - MARGIN - SIDE_WIDTH.right, y: MARGIN, width: SIDE_WIDTH.right, height };
  const { left, right } = insets(reserved);
  const x = left || MARGIN;
  return { x, y: MARGIN, width: Math.max(size.width - x - (right || MARGIN), 200), height: TOP_HEIGHT };
}

const seconds = () => performance.now() / 1000;

/** Which of the viewer's edge panels show: `EdgeZones` with a clock, and pins that are remembered. */
export class EdgePanels extends Observable {
  private readonly zones: EdgeZones;
  private pointer: Point2D | null = null;
  private view: Size2D = { width: 0, height: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private shown = '';
  private savedPins = '';

  constructor(private readonly settings: SettingsStore) {
    super();
    const saved = settings.get(Keys.pinnedEdges);
    const pinned = Array.isArray(saved) ? PanelEdge.allCases.filter((edge) => saved.includes(edge)) : [];
    this.zones = new EdgeZones({ pinned });
    this.savedPins = [...this.pinned].sort().join();
    this.apply();
  }

  get visible(): ReadonlySet<PanelEdge> {
    return this.zones.visible;
  }

  /** Those the photo is fitted beside. */
  get reserved(): ReadonlySet<PanelEdge> {
    return this.zones.reservedEdges;
  }

  get pinned(): ReadonlySet<PanelEdge> {
    return this.zones.pinned;
  }

  get size(): Size2D {
    return this.view;
  }

  /** The viewer's size, in the interface's own pixels, as everything here. */
  setSize(size: Size2D): void {
    if (size.width === this.view.width && size.height === this.view.height) return;
    this.view = size;
    this.changed();
  }

  /** Where the pointer is; null: it left the viewer. */
  pointerMoved(to: Point2D | null): void {
    this.pointer = to;
    this.update();
  }

  toggle(edge: PanelEdge): void {
    this.zones.toggle(edge);
    this.apply();
  }

  togglePin(edge: PanelEdge): void {
    this.zones.togglePin(edge);
    this.apply();
  }

  toggleChrome(): void {
    this.zones.toggleChrome();
    this.apply();
  }

  /** Closes the panels that aren't pinned; false when none was showing. */
  close(): boolean {
    const closed = this.zones.closeUnpinned();
    this.apply();
    return closed;
  }

  /** The viewer closed: nothing opens or closes by itself any more. */
  rest(): void {
    this.pointer = null;
    this.close();
  }

  private update(): void {
    const { pointer, view: size, visible, reserved } = this;
    const panels = Object.fromEntries([...visible].map((edge) => [edge, panelFrame(edge, size, reserved)]));
    this.zones.update({ pointer, size, panels, now: seconds() });
    this.apply();
  }

  private apply(): void {
    clearTimeout(this.timer);
    const next = this.zones.nextDeadline;
    // A dwell or a delay ends though the pointer rests.
    if (next !== null) this.timer = setTimeout(() => this.update(), Math.max(next - seconds(), 0) * 1000 + 5);
    const shown = [...this.visible, '|', ...this.pinned].join();
    if (shown === this.shown) return;
    this.shown = shown;
    // Its key unpins a panel too.
    const pins = [...this.pinned].sort();
    if (pins.join() !== this.savedPins) {
      this.savedPins = pins.join();
      this.settings.set(Keys.pinnedEdges, pins);
    }
    this.changed();
  }
}
