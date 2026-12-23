import { expect, test } from 'vitest';
import { BrowserLayout, CellGrid } from '../../src/ui/browser/layout.ts';

const resolve = (total: number, sidebar: number, preview: number, showPreview = true) =>
  BrowserLayout.resolve(total, { sidebar, preview }, showPreview);

test('the panes: the cases of BrowserLayoutTests.swift', () => {
  expect(resolve(1600, 248, 480)).toMatchObject({ sidebarWidth: 248, mainWidth: 1351, previewWidth: 480, contentWidth: 870 });
  const half = resolve(1150, 248, 760);
  expect(half).toMatchObject({ sidebarWidth: 248, mainWidth: 901, contentWidth: 260, previewWidth: 640 });
  expect(half.previewRange[1]).toBe(640);
  expect(resolve(900, 480, 760)).toMatchObject({ sidebarWidth: 418, mainWidth: 481, previewWidth: 220, contentWidth: 260 });
  expect(resolve(1280, 248, 760, false)).toMatchObject({ mainWidth: 1031, previewWidth: 0, contentWidth: 1031 });
  for (const width of [0, 200, 600]) {
    const l = resolve(width, 300, 500);
    expect(Math.min(l.sidebarWidth, l.mainWidth, l.previewWidth, l.contentWidth)).toBeGreaterThanOrEqual(0);
    expect(l.sidebarWidth + l.mainWidth).toBeLessThanOrEqual(width);
    expect(l.sidebarRange[0]).toBeLessThanOrEqual(l.sidebarRange[1]);
    expect(l.previewRange[0]).toBeLessThanOrEqual(l.previewRange[1]);
  }
});

const grid: CellGrid = { count: 11, columns: 4, cellWidth: 100, cellHeight: 80, gap: 10, padding: { x: 16, y: 16 } };

test('the grid: how many fit, and which are in view', () => {
  expect(CellGrid.columnsIn(462, 100, 10, 16)).toBe(4);
  expect(CellGrid.columnsIn(461, 100, 10, 16)).toBe(3);
  expect(CellGrid.columnsIn(20, 100, 10, 16)).toBe(1);
  expect(CellGrid.height(grid)).toBe(32 + 3 * 80 + 20);
  expect(CellGrid.height({ ...grid, count: 0 })).toBe(32);
  expect(CellGrid.inView(grid, 0, 100)).toEqual([0, 4]);
  expect(CellGrid.inView(grid, 100, 200)).toEqual([0, 11]);
  expect(CellGrid.inView(grid, 110, 190)).toEqual([4, 8]);
  expect(CellGrid.inView(grid, 110, 190, 1)).toEqual([0, 11]);
  expect(CellGrid.inView(grid, 5000, 6000)).toEqual([11, 11]);
});

test('the grid: what a rectangle touches, and how far to scroll', () => {
  expect(CellGrid.touching(grid, { x: 100, y: 90, width: 30, height: 30 })).toEqual([0, 1, 4, 5]);
  expect(CellGrid.touching(grid, { x: 117, y: 0, width: 8, height: 400 })).toEqual([]);
  expect(CellGrid.touching(grid, { x: 0, y: 200, width: 2000, height: 1 })).toEqual([8, 9, 10]);
  expect(CellGrid.offsetShowing(grid, 0, 90, 200)).toBe(0);
  expect(CellGrid.offsetShowing(grid, 5, 20, 200)).toBe(20);
  expect(CellGrid.offsetShowing(grid, 9, 0, 200)).toBe(92);
});
