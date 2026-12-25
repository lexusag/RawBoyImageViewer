import { expect, test } from 'vitest';
import { PhotoFileType } from '../../src/kit/index.ts';

test.each(['DSCF0001.RAF', 'a.dng', 'IMG_1.CR3', 'x.Arw'])('raw: %s', (name) => {
  expect(PhotoFileType.of(name)).toBe('raw');
});

test.each(['a.jpg', 'B.JPEG', 'c.heic', 'd.tif', 'e.png'])('display file: %s', (name) => {
  expect(PhotoFileType.of(name)).toBe('display');
});

test.each(['a.mp4', 'B.MOV', 'c.m4v', 'd.mkv', 'take.RBRAW'])('video: %s', (name) => {
  expect(PhotoFileType.of(name)).toBe('video');
});

test.each(['IMG_1.xmp', 'notes.txt', 'noextension', '.jpg', 'a.jpg.part'])('ignored: %s', (name) => {
  expect(PhotoFileType.of(name)).toBeNull();
});
