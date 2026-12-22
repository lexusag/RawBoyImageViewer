import { expect, test } from 'vitest';
import { PhotoOrder, type PhotoSort } from '../../src/kit/index.ts';

const photos = [
  { date: '2026:10:01 12:00:00', name: 'IMG_10.CR3' },
  { date: '2026:10:01 12:00:05', name: 'img_9.CR3' },
  { date: null, name: 'DSCF0001.RAF' },
  { date: '2026:09:30 08:00:00', name: 'IMG_2.CR3' },
  { date: null, name: 'A.dng' },
];
const sorted = (sort: PhotoSort) => photos.toSorted((a, b) => PhotoOrder.compare(sort, a, b)).map((p) => p.name);

test('by date, then undated by name', () => {
  expect(sorted('date')).toEqual(['IMG_2.CR3', 'IMG_10.CR3', 'img_9.CR3', 'A.dng', 'DSCF0001.RAF']);
  expect(PhotoOrder.inOrder('date', photos[0], photos[1])).toBe(true);
  expect(PhotoOrder.inOrder('date', photos[1], photos[0])).toBe(false);
  expect(PhotoOrder.inOrder('date', photos[0], photos[0])).toBe(false);
});

test('by name, with numbers by value', () => {
  expect(sorted('name')).toEqual(['A.dng', 'DSCF0001.RAF', 'IMG_2.CR3', 'img_9.CR3', 'IMG_10.CR3']);
});

test('valid dates', () => {
  expect(PhotoOrder.validDate('2026:10:01 12:00:00\0')).toBe('2026:10:01 12:00:00');
  expect(PhotoOrder.validDate('0000:00:00 00:00:00')).toBeNull();
  expect(PhotoOrder.validDate('    :  :     :  :  ')).toBeNull();
  expect(PhotoOrder.validDate(undefined)).toBeNull();
  expect(PhotoOrder.fileDate(1_792_599_059_000, 'UTC')).toBe('2026:10:21 16:10:59');
  expect(PhotoOrder.fileDate(1_792_627_200_000, 'UTC')).toBe('2026:10:22 00:00:00');
  expect(PhotoOrder.fileDate(1_792_599_059_000)).toBe(
    PhotoOrder.fileDate(1_792_599_059_000, Intl.DateTimeFormat().resolvedOptions().timeZone));
  expect(PhotoOrder.fileDate(null)).toBeNull();
});

test('next photo after a removal in the viewer', () => {
  const next = (remaining: string[], current: string, index: number) =>
    PhotoOrder.nextAfterRemoval({ previous: ['a', 'b', 'c', 'd'], remaining, current, index });
  // Deleting a photo in the middle advances to the next photo.
  expect(next(['a', 'c', 'd'], 'b', 1)).toBe('c');
  // Deleting the first photo selects the new first photo.
  expect(next(['b', 'c', 'd'], 'a', 0)).toBe('b');
  // Deleting the last photo steps back to the new last photo.
  expect(next(['a', 'b', 'c'], 'd', 3)).toBe('c');
  // Deleting the current photo along with an earlier one still selects the photo after the current one.
  expect(next(['b', 'd'], 'c', 2)).toBe('d');
  // Keeping the current photo leaves it selected even when earlier photos are removed.
  expect(next(['b', 'c', 'd'], 'c', 2)).toBe('c');
  // Removing all photos leaves nothing.
  expect(next([], 'b', 1)).toBeNull();
});

test('selection after a removal in the browser', () => {
  const after = (remainingPhotos: string[], selection: string[], anchor: string, previousPhotos = ['a', 'b', 'c', 'd']) =>
    PhotoOrder.selectionAfterRemoval({ previousPhotos, remainingPhotos, selection: new Set(selection), anchor });
  // Deleting the selected middle photo selects the next photo.
  expect(after(['a', 'c', 'd'], ['b'], 'b')).toEqual({ selection: new Set(['c']), anchor: 'c' });
  // Deleting the last photo selects the new last photo.
  expect(after(['a', 'b', 'c'], ['d'], 'd')).toEqual({ selection: new Set(['c']), anchor: 'c' });
  // Deleting a range of photos selects the photo immediately after the deleted range.
  expect(after(['a', 'd'], ['b', 'c'], 'b')).toEqual({ selection: new Set(['d']), anchor: 'd' });
  // When part of the selection survives, the surviving selection is kept.
  expect(after(['a', 'c', 'd'], ['b', 'c'], 'b')).toEqual({ selection: new Set(['c']), anchor: 'c' });
  // Deleting the last remaining photo clears the selection.
  expect(after([], ['a'], 'a', ['a'])).toEqual({ selection: new Set(), anchor: null });
});

test('selection after a removal, with folders', () => {
  const previousPhotos = ['a', 'b', 'c'];
  const previousItems = ['folder:x', 'a', 'b', 'c'];
  const after = (remainingPhotos: string[], remainingItems: string[] | undefined, selection: string[], anchor: string) =>
    PhotoOrder.selectionAfterRemoval({
      previousPhotos, remainingPhotos, previousItems: remainingItems && previousItems, remainingItems,
      selection: new Set(selection), anchor,
    });
  // A folder item whose folder survives keeps the selection.
  expect(after(['a', 'c'], ['folder:x', 'a', 'c'], ['folder:x', 'b'], 'b'))
    .toEqual({ selection: new Set(['folder:x']), anchor: 'folder:x' });
  // A removed folder alone selects the next remaining item.
  expect(after(previousPhotos, previousPhotos, ['folder:x'], 'folder:x')).toEqual({ selection: new Set(['a']), anchor: 'a' });
  // No selection and the anchor's photo removed: the anchor moves to the next photo, selection stays empty.
  expect(after(['a', 'c'], undefined, [], 'b')).toEqual({ selection: new Set(), anchor: 'c' });
  // An empty item list is not replaced by the photo list.
  expect(after([], [], ['b'], 'b')).toEqual({ selection: new Set(), anchor: null });
});
