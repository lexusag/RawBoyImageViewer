import { expect, test } from 'vitest';
import { SelectionSummary } from '../../src/kit/index.ts';

const text = (files: number, folders: number, bytes?: number | null) => SelectionSummary.text({ files, folders, bytes });

test('files only', () => {
  expect(text(0, 0)).toBe('0 files selected');
  expect(text(1, 0)).toBe('1 file selected');
  expect(text(3, 0)).toBe('3 files selected');
});

test('folders are named only when selected', () => {
  expect(text(3, 1)).toBe('3 files, 1 folder selected');
  expect(text(1, 2)).toBe('1 file, 2 folders selected');
  expect(text(0, 2)).toBe('2 folders selected');
});

test('the size is shown when files are selected', () => {
  expect(text(1, 0, 1_500_000)).toBe('1 file selected · 1.5 MB');
  expect(text(3, 0, 48_200_000)).toBe('3 files selected · 48.2 MB');
  expect(text(3, 1, 48_200_000)).toBe('3 files, 1 folder selected · 48.2 MB');
  expect(text(0, 0, 0)).toBe('0 files selected');
  expect(text(0, 2, 1_500_000)).toBe('2 folders selected');
  expect(text(2, 0, null)).toBe('2 files selected');
});
