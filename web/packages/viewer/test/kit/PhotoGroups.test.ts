import { expect, test } from 'vitest';
import { PhotoGroups } from '../../src/kit/index.ts';

const mains = (names: string[]) => PhotoGroups.group(names).map((g) => g.main);

test('a raw and its JPEG are one photo, with the raw as main', () => {
  expect(PhotoGroups.group(['DSCF1.JPG', 'DSCF1.RAF', 'notes.txt']))
    .toEqual([{ stem: 'DSCF1', main: 'DSCF1.RAF', companions: ['DSCF1.JPG'], sidecars: [] }]);
});

test('a .jpg and a .jpeg of one name are two photos', () => {
  const groups = PhotoGroups.group(['a.jpg', 'a.jpeg', 'a.jpeg.xmp']);
  expect(groups.map((g) => g.main)).toEqual(['a.jpeg', 'a.jpg']);
  expect(groups.every((g) => g.companions.length === 0)).toBe(true);
  expect(groups[0].sidecars).toEqual(['a.jpeg.xmp']);
  expect(groups[1].sidecars).toEqual([]);
  expect(PhotoGroups.group(['a.jpg', 'a.jpeg', 'a.cr2'])).toHaveLength(1);
});

test('a raw take keeps its sound, motion data and summary', () => {
  const groups = PhotoGroups.group(['take.rbraw', 'take.wav', 'take.motion', 'take.json', 'other.wav', 'IMG_1.json', 'IMG_1.jpg']);
  expect(groups.map((g) => g.main)).toEqual(['IMG_1.jpg', 'take.rbraw']);
  expect(groups[0]!.companions).toEqual([]);
  expect(groups[1]!.companions).toEqual(['take.json', 'take.motion', 'take.wav']);
});

test('a video is never main when a picture shares its name', () => {
  const groups = PhotoGroups.group(['IMG_1.AVI', 'IMG_1.HEIC', 'clip.mp4']);
  expect(groups.map((g) => g.main)).toEqual(['clip.mp4', 'IMG_1.HEIC']);
  expect(groups[1].companions).toEqual(['IMG_1.AVI']);
});

test('names compare case-insensitively', () => {
  expect(mains(['img_1.jpg', 'IMG_1.ARW'])).toEqual(['IMG_1.ARW']);
});

test('names compare however their accents are written', () => {
  // As Swift's strings do: a letter with its accent, or the letter and then the accent.
  expect(mains(['Caf\u00e9.jpg', 'Cafe\u0301.ARW'])).toEqual(['Cafe\u0301.ARW']);
});

test('natural order', () => {
  expect(mains(['IMG_10.jpg', 'IMG_2.jpg', 'IMG_1.jpg'])).toEqual(['IMG_1.jpg', 'IMG_2.jpg', 'IMG_10.jpg']);
});

test('sidecars of every kind', () => {
  const groups = PhotoGroups.group(['IMG_1.CR2', 'IMG_1.xmp', 'IMG_1.CR2.xmp', 'IMG_1_01.CR2.xmp', 'IMG_2.jpg', 'orphan.xmp']);
  expect(groups.map((g) => g.main)).toEqual(['IMG_1.CR2', 'IMG_2.jpg']);
  expect(groups[0].sidecars).toEqual(['IMG_1.CR2.xmp', 'IMG_1.xmp', 'IMG_1_01.CR2.xmp']);
  expect(groups[1].sidecars).toEqual([]);
});

test('a numbered photo is not a duplicate', () => {
  // IMG_1_01.CR2 exists itself, so its sidecar is its own, not a darktable duplicate of IMG_1.CR2.
  const groups = PhotoGroups.group(['IMG_1.CR2', 'IMG_1_01.CR2', 'IMG_1_01.CR2.xmp']);
  expect(groups.find((g) => g.main === 'IMG_1_01.CR2')?.sidecars).toEqual(['IMG_1_01.CR2.xmp']);
  expect(groups.find((g) => g.main === 'IMG_1.CR2')?.sidecars).toEqual([]);
});

test('stem', () => {
  expect(PhotoGroups.stem('IMG_1.CR2.xmp')).toBe('IMG_1.CR2');
  expect(PhotoGroups.stem('.hidden')).toBe('.hidden');
  expect(PhotoGroups.stem('plain')).toBe('plain');
});

test('a suffix goes after the photo’s stem', () => {
  expect(PhotoGroups.withSuffix('IMG_1.CR2.xmp', 'IMG_1', '-2')).toBe('IMG_1-2.CR2.xmp');
  expect(PhotoGroups.withSuffix('img_1_01.CR2.xmp', 'IMG_1', '-2')).toBe('img_1-2_01.CR2.xmp');
  expect(PhotoGroups.withSuffix('img_1.jpg', 'IMG_1', '-1')).toBe('img_1-1.jpg');
  expect(PhotoGroups.withSuffix('other.jpg', 'IMG_1', '-2')).toBe('other-2.jpg');
});
