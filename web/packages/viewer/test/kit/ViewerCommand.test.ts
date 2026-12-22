import { expect, test } from 'vitest';
import { AutoImport, VideoImport } from '../../src/kit/index.ts';

const values = (link: string | null, name: string) => new URL(link!).searchParams.getAll(name);

test('the Auto link carries how and every path', () => {
  const paths = ['/Photos/a b.RAF', '/Photos/Day & night'];
  const link = AutoImport.link('film', paths);
  expect(link).toBe('rawboy-desktop://auto?as=film&path=/Photos/a%20b.RAF&path=/Photos/Day%20%26%20night');
  expect(values(link, 'as')).toEqual(['film']);
  expect(values(link, 'path')).toEqual(paths);
});

test('the Video link carries every path', () => {
  const paths = ['/V/a b.mov', '/V/c&d.mp4'];
  const link = VideoImport.link(paths);
  expect(new URL(link!).host).toBe('video');
  expect(values(link, 'path')).toEqual(paths);
});

test('the choices and their labels', () => {
  expect(AutoImport.allCases).toEqual(['looks', 'film', 'plain']);
  expect(AutoImport.allCases.map(AutoImport.label)).toEqual(['Looks', 'Film', 'As is']);
});

// Not in the Swift tests.
test('Windows paths survive the link', () => {
  const paths = ['C:\\Фото\\a+b #1 100%.CR3', '\\\\nas\\photos\\x=y.dng'];
  expect(values(AutoImport.link('plain', paths), 'path')).toEqual(paths);
  expect(VideoImport.link(['C:\\broken \ud800.mov'])).toBeNull();
});
