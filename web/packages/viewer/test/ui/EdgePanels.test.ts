import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SettingsStore } from '../../src/host/index.ts';
import { EdgePanels, insets, panelFrame } from '../../src/ui/viewer/EdgePanels.ts';

let saved: Map<string, unknown>;
const settings = () => ({ get: (key: string) => saved.get(key), set: (key: string, value: unknown) => saved.set(key, value) }) as unknown as SettingsStore;
const size = { width: 1600, height: 900 };
const make = () => {
  const panels = new EdgePanels(settings());
  panels.setSize(size);
  return panels;
};

beforeEach(() => {
  saved = new Map();
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

test('a panel opens where the pointer rests at the edge, and closes a moment after it left', () => {
  const panels = make();
  panels.pointerMoved({ x: 2, y: 400 });
  expect([...panels.visible]).toEqual([]);
  vi.advanceTimersByTime(130);
  expect([...panels.visible]).toEqual(['left']);
  panels.pointerMoved({ x: 310, y: 400 }); // within its margin
  vi.advanceTimersByTime(1000);
  expect([...panels.visible]).toEqual(['left']);
  panels.pointerMoved({ x: 800, y: 400 });
  vi.advanceTimersByTime(290);
  expect([...panels.visible]).toEqual(['left']);
  vi.advanceTimersByTime(20);
  expect([...panels.visible]).toEqual([]);
});

test('pins are remembered, also when a key takes one away', () => {
  const panels = make();
  panels.togglePin('right');
  panels.togglePin('left');
  expect(saved.get('viewer.pinnedEdges')).toEqual(['left', 'right']);
  expect([...make().visible]).toEqual(['left', 'right']);
  panels.toggle('left');
  expect(saved.get('viewer.pinnedEdges')).toEqual(['right']);
  panels.toggleChrome();
  expect([[...panels.visible], [...panels.reserved]]).toEqual([[], []]);
  expect([...make().visible]).toEqual(['right']);
});

test('the top panel stays between pinned ones, and the photo beside all of them', () => {
  const pinned = new Set(['left', 'top'] as const);
  expect(insets(pinned)).toEqual({ left: 304, right: 0, top: 160 });
  expect(panelFrame('top', size, pinned)).toEqual({ x: 304, y: 12, width: 1284, height: 136 });
  expect(panelFrame('right', size, pinned)).toEqual({ x: 1268, y: 12, width: 320, height: 876 });
});
