import { expect, test } from 'vitest';
import { posixPaths, windowsPaths } from '../../src/host/index.ts';
import { RecentFolders } from '../../src/kit/index.ts';

const { same } = posixPaths;
const path = (name: string) => `/Photos/${name}`;
const remember = (count: number) => {
  let recent: string[] = [];
  for (let i = 1; i <= count; i++) recent = RecentFolders.remembering(path(`f${i}`), recent, same);
  return recent;
};

test('remembering moves a folder to the front and keeps eight', () => {
  let recent = remember(10);
  expect(recent).toHaveLength(8);
  expect(recent[0]).toBe(path('f10'));
  recent = RecentFolders.remembering(path('f5'), recent, same);
  expect(recent[0]).toBe(path('f5'));
  expect(recent.filter((f) => f === path('f5'))).toHaveLength(1);
  expect(recent).toHaveLength(8);
});

test('toggling pins last, and unpins', () => {
  let pinned = RecentFolders.toggling(path('a'), [], same);
  pinned = RecentFolders.toggling(path('b'), pinned, same);
  expect(pinned).toEqual([path('a'), path('b')]);
  expect(RecentFolders.toggling(path('a'), pinned, same)).toEqual([path('b')]);
});

test('pinned folders come first and survive the limit', () => {
  const listed = RecentFolders.listed(remember(20), [path('old')], same);
  expect(listed[0]).toBe(path('old'));
  expect(listed).toHaveLength(1 + RecentFolders.shown);
  expect(listed[1]).toBe(path('f20'));
});

test('a pinned folder is listed once', () => {
  expect(RecentFolders.listed([path('a'), path('b'), path('c')], [path('b')], same)).toEqual([path('b'), path('a'), path('c')]);
});

test("Windows' folders are the same whatever their case", () => {
  expect(RecentFolders.remembering('C:\\Photos', ['c:\\photos', 'D:\\'], windowsPaths.same)).toEqual(['C:\\Photos', 'D:\\']);
});
