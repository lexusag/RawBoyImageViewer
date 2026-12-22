import { Rect2D, type Point2D, type Size2D } from './Geometry.ts';

/**
 * The screen edges that reveal panels: left for actions, right for photo details, top for the folder's filmstrip. The
 * bottom is the previous/next band (`BottomBand`), not a panel.
 */
export type PanelEdge = 'left' | 'right' | 'top';

export const PanelEdge = { allCases: ['left', 'right', 'top'] as readonly PanelEdge[] };

/** Timings and sizes of the edge zones, in CSS pixels and seconds. */
export interface EdgeZoneConfig {
  /** How close to an edge the pointer must be to start opening its panel. */
  readonly triggerWidth: number;
  /** How long the pointer must rest there, so passing over an edge doesn't flicker a panel open. */
  readonly dwell: number;
  /** How far outside an open panel the pointer may stray without closing it. */
  readonly grace: number;
  /** How long after the pointer leaves a panel (and its grace margin) it closes. */
  readonly closeDelay: number;
  /** Corners that open nothing, so two panels never open together. */
  readonly cornerDeadZone: number;
}

export const EdgeZoneConfig = {
  standard: { triggerWidth: 8, dwell: 0.12, grace: 24, closeDelay: 0.3, cornerDeadZone: 24 } as EdgeZoneConfig,
};

export type EdgeZonePhase =
  | { readonly kind: 'closed' }
  /** The pointer reached the edge at `since`; the panel opens after the dwell. */
  | { readonly kind: 'arming'; readonly since: number }
  /** Opened by the pointer: stays while the pointer is over it or near it. */
  | { readonly kind: 'open' }
  /** The pointer left at `since`; the panel closes after the close delay unless it comes back. */
  | { readonly kind: 'closing'; readonly since: number }
  /** Opened by a key or a touch swipe: stays until closed the same way, or another panel opens. */
  | { readonly kind: 'held' };

const closed: EdgeZonePhase = { kind: 'closed' };

/**
 * Which edge panels show, from the pointer, the keys and the pins. Pure logic with the time passed in, so it is tested
 * without timers; the view calls `update` on pointer moves and again at `nextDeadline`.
 *
 * Coordinates are the viewer's, y down. Only one unpinned panel shows at a time.
 */
export class EdgeZones {
  readonly config: EdgeZoneConfig;
  private readonly phases: Record<PanelEdge, EdgeZonePhase> = { left: closed, right: closed, top: closed };
  private readonly pins: Set<PanelEdge>;
  private hidden = false;

  constructor(options: { config?: Partial<EdgeZoneConfig>; pinned?: Iterable<PanelEdge> } = {}) {
    this.config = { ...EdgeZoneConfig.standard, ...options.config };
    this.pins = new Set(options.pinned);
  }

  /** Pinned panels always show (unless the chrome is hidden) and the photo fits beside them. */
  get pinned(): ReadonlySet<PanelEdge> {
    return new Set(this.pins);
  }

  /** Tab: pinned panels hidden too, for a clean look at the photo. Edges still reveal their panels. */
  get chromeHidden(): boolean {
    return this.hidden;
  }

  phase(edge: PanelEdge): EdgeZonePhase {
    return this.phases[edge];
  }

  /** The panels to show. */
  get visible(): ReadonlySet<PanelEdge> {
    return new Set(PanelEdge.allCases.filter((edge) => (this.pins.has(edge) ? !this.hidden : this.isShowing(edge))));
  }

  /** Pinned panels that take room from the photo. */
  get reservedEdges(): ReadonlySet<PanelEdge> {
    return new Set(this.hidden ? [] : this.pins);
  }

  /** The edge whose trigger strip holds [p], if any: none in the corners. */
  hotEdge(p: Point2D, size: Size2D): PanelEdge | null {
    const { triggerWidth: t, cornerDeadZone: c } = this.config;
    const nearLeft = p.x <= t;
    const nearRight = p.x >= size.width - t;
    const inCornerColumn = p.x <= c || p.x >= size.width - c;
    const inCornerRow = p.y <= c || p.y >= size.height - c;
    if (p.y <= t && !inCornerColumn) return 'top';
    if ((nearLeft || nearRight) && !inCornerRow) return nearLeft ? 'left' : 'right';
    return null;
  }

  /**
   * Updates the phases for the pointer (null: outside the viewer) at the time [now]. [panels] are the frames of the
   * panels as they show, for the grace margin.
   */
  update(input: {
    pointer: Point2D | null;
    size: Size2D;
    panels: Partial<Record<PanelEdge, Rect2D>>;
    now: number;
  }): void {
    const { pointer, size, panels, now } = input;
    const { dwell, grace, closeDelay } = this.config;
    const hot = pointer && this.hotEdge(pointer, size);
    for (const edge of this.unpinned) {
      const isHot = hot === edge;
      const frame = panels[edge];
      const isNear = isHot || (!!pointer && !!frame && Rect2D.contains(Rect2D.expanded(frame, grace), pointer));
      const phase = this.phases[edge];
      switch (phase.kind) {
        case 'closed':
          if (isHot) this.phases[edge] = { kind: 'arming', since: now };
          break;
        case 'arming':
          if (!isHot) this.phases[edge] = closed;
          else if (now - phase.since >= dwell) this.open(edge, 'open');
          break;
        case 'open':
          if (!isNear) this.phases[edge] = { kind: 'closing', since: now };
          break;
        case 'closing':
          if (isNear) this.phases[edge] = { kind: 'open' };
          else if (now - phase.since >= closeDelay) this.phases[edge] = closed;
          break;
        case 'held':
          break;
      }
    }
  }

  /** When `update` must run again even if the pointer doesn't move (a dwell or close delay ends), or null. */
  get nextDeadline(): number | null {
    let next: number | null = null;
    for (const phase of Object.values(this.phases)) {
      if (phase.kind !== 'arming' && phase.kind !== 'closing') continue;
      const deadline = phase.since + (phase.kind === 'arming' ? this.config.dwell : this.config.closeDelay);
      if (next === null || deadline < next) next = deadline;
    }
    return next;
  }

  /** A key (or a swipe in from the edge): shows the panel until asked again; a pinned panel is unpinned and closed. */
  toggle(edge: PanelEdge): void {
    if (this.pins.delete(edge)) {
      this.phases[edge] = closed;
      return;
    }
    this.hidden = false;
    if (this.isShowing(edge)) this.phases[edge] = closed;
    else this.open(edge, 'held');
  }

  /** Pins a showing panel, or unpins it (it then stays open while the pointer is there). */
  togglePin(edge: PanelEdge): void {
    if (this.pins.delete(edge)) {
      this.phases[edge] = { kind: 'open' };
    } else {
      this.pins.add(edge);
      this.phases[edge] = closed;
      this.hidden = false;
    }
  }

  /** Tab: hides every panel, pinned ones included; again shows the pinned ones. */
  toggleChrome(): void {
    this.hidden = !this.hidden;
    if (this.hidden) this.closeUnpinned();
  }

  /** Closes every unpinned panel. Returns whether one was showing (Esc closes panels before the viewer). */
  closeUnpinned(): boolean {
    const wasShowing = this.unpinned.some((edge) => this.isShowing(edge));
    for (const edge of this.unpinned) this.phases[edge] = closed;
    return wasShowing;
  }

  private get unpinned(): PanelEdge[] {
    return PanelEdge.allCases.filter((edge) => !this.pins.has(edge));
  }

  /** Whether the pointer or a key has [edge]'s panel open, pins aside. */
  private isShowing(edge: PanelEdge): boolean {
    const { kind } = this.phases[edge];
    return kind === 'open' || kind === 'closing' || kind === 'held';
  }

  private open(edge: PanelEdge, kind: 'open' | 'held'): void {
    for (const other of this.unpinned) this.phases[other] = closed;
    this.phases[edge] = { kind };
  }
}
