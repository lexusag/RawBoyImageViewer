import { expect, test } from 'vitest';
import { EdgeZones, type PanelEdge, type Point2D, type Rect2D } from '../../src/kit/index.ts';

const size = { width: 1000, height: 600 };
const right: Rect2D = { x: 668, y: 12, width: 320, height: 576 };
const p = (x: number, y: number): Point2D => ({ x, y });

function move(zones: EdgeZones, pointer: Point2D | null, now: number, panels: Partial<Record<PanelEdge, Rect2D>> = {}) {
  zones.update({ pointer, size, panels, now });
}

const visible = (zones: EdgeZones) => [...zones.visible].sort();

function opened(edge: PanelEdge, at: Point2D): EdgeZones {
  const zones = new EdgeZones();
  move(zones, at, 0);
  move(zones, at, 0.2);
  expect(visible(zones)).toEqual([edge]);
  return zones;
}

test('opens after the dwell only', () => {
  const zones = new EdgeZones();
  move(zones, p(998, 300), 0);
  expect(visible(zones)).toEqual([]);
  expect(zones.nextDeadline).toBe(0.12);
  move(zones, p(998, 300), 0.13);
  expect(visible(zones)).toEqual(['right']);
  expect(zones.nextDeadline).toBeNull();
});

test('passing over an edge opens nothing', () => {
  const zones = new EdgeZones();
  move(zones, p(998, 300), 0);
  move(zones, p(900, 300), 0.05);
  move(zones, p(900, 300), 0.5);
  expect(visible(zones)).toEqual([]);
});

test('stays over the panel and its grace margin', () => {
  const zones = opened('right', p(998, 300));
  move(zones, p(700, 300), 1, { right });
  move(zones, p(650, 300), 2, { right }); // 18 px outside
  expect(visible(zones)).toEqual(['right']);
  expect(zones.phase('right')).toEqual({ kind: 'open' });
});

test('closes after the delay unless the pointer comes back', () => {
  const zones = opened('right', p(998, 300));
  move(zones, p(300, 300), 1, { right });
  expect(visible(zones)).toEqual(['right']);
  expect(zones.nextDeadline).toBe(1.3);
  move(zones, p(700, 300), 1.2, { right });
  move(zones, p(700, 300), 2, { right });
  expect(visible(zones)).toEqual(['right']);
  move(zones, p(300, 300), 3, { right });
  move(zones, p(300, 300), 3.31, { right });
  expect(visible(zones)).toEqual([]);
});

test('corners open nothing', () => {
  const zones = new EdgeZones();
  expect(zones.hotEdge(p(2, 2), size)).toBeNull();
  expect(zones.hotEdge(p(998, 590), size)).toBeNull();
  expect(zones.hotEdge(p(500, 3), size)).toBe('top');
  expect(zones.hotEdge(p(3, 300), size)).toBe('left');
});

test('one unpinned panel at a time', () => {
  const zones = opened('right', p(998, 300));
  zones.toggle('left');
  expect(visible(zones)).toEqual(['left']);
});

test('a panel held by a key ignores the pointer', () => {
  const zones = new EdgeZones();
  zones.toggle('right');
  move(zones, p(100, 300), 10, { right });
  expect(visible(zones)).toEqual(['right']);
  zones.toggle('right');
  expect(visible(zones)).toEqual([]);
});

test('pinned panels stay and reserve room', () => {
  const zones = opened('right', p(998, 300));
  zones.togglePin('right');
  move(zones, p(100, 300), 10);
  move(zones, p(100, 300), 20);
  expect(visible(zones)).toEqual(['right']);
  expect([...zones.reservedEdges]).toEqual(['right']);
  zones.toggle('left');
  expect(visible(zones)).toEqual(['left', 'right']);
});

test('Tab hides everything, then brings the pins back', () => {
  const zones = new EdgeZones({ pinned: ['right'] });
  zones.toggle('top');
  zones.toggleChrome();
  expect(visible(zones)).toEqual([]);
  expect([...zones.reservedEdges]).toEqual([]);
  zones.toggleChrome();
  expect(visible(zones)).toEqual(['right']);
});

test('Esc closes unpinned panels first', () => {
  const zones = new EdgeZones({ pinned: ['right'] });
  zones.toggle('left');
  expect(zones.closeUnpinned()).toBe(true);
  expect(zones.closeUnpinned()).toBe(false);
  expect(visible(zones)).toEqual(['right']);
});

test('leaving the window closes after the delay', () => {
  const zones = opened('top', p(500, 2));
  move(zones, null, 1);
  move(zones, null, 1.4);
  expect(visible(zones)).toEqual([]);
});

// Not in the Swift tests.

test('toggling a pinned panel unpins and closes it, unpinning keeps it open', () => {
  const zones = new EdgeZones({ pinned: ['left', 'right'] });
  zones.toggle('left');
  zones.togglePin('right');
  expect([...zones.pinned]).toEqual([]);
  expect(visible(zones)).toEqual(['right']);
  expect([...zones.reservedEdges]).toEqual([]);
});

test('a key brings hidden panels back, an edge does not', () => {
  const zones = new EdgeZones({ pinned: ['right'] });
  zones.toggleChrome();
  move(zones, p(2, 300), 0);
  move(zones, p(2, 300), 0.2);
  expect(visible(zones)).toEqual(['left']);
  expect(zones.chromeHidden).toBe(true);
  zones.toggle('top');
  expect(visible(zones)).toEqual(['right', 'top']);
  expect(zones.chromeHidden).toBe(false);
});

test('its own timings can be given', () => {
  const zones = new EdgeZones({ config: { dwell: 1 } });
  move(zones, p(2, 300), 0);
  expect(zones.nextDeadline).toBe(1);
  expect(zones.config.closeDelay).toBe(0.3);
});
