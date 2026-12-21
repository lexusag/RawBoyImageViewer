import { expect, test } from 'vitest';
import { posixPaths, windowsPaths } from '../src/host/index.ts';

test('browser paths', () => {
  expect(posixPaths.join('/Photos', 'a.jpg')).toBe('/Photos/a.jpg');
  expect(posixPaths.join('/', 'a.jpg')).toBe('/a.jpg');
  expect(posixPaths.parent('/Photos/a.jpg')).toBe('/Photos');
  expect(posixPaths.parent('/Photos')).toBe('/');
  expect(posixPaths.parent('/')).toBeNull();
  expect(posixPaths.name('/Photos/a.jpg')).toBe('a.jpg');
  expect(posixPaths.name('/')).toBe('/');
  expect(posixPaths.same('/a', '/A')).toBe(false);
});

test.each([
  ['C:\\Photos\\a.jpg', 'C:\\Photos', 'a.jpg'],
  ['C:\\Photos', 'C:\\', 'Photos'],
  ['C:\\', null, 'C:\\'],
  ['\\\\nas\\share\\Photos', '\\\\nas\\share\\', 'Photos'],
  ['\\\\nas\\share\\', null, '\\\\nas\\share\\'],
  ['\\\\nas\\share', null, '\\\\nas\\share'],
  ['\\\\?\\C:\\Photos\\a.jpg', '\\\\?\\C:\\Photos', 'a.jpg'],
  ['\\\\?\\C:\\Photos', '\\\\?\\C:\\', 'Photos'],
  ['\\\\?\\UNC\\nas\\share\\Photos', '\\\\?\\UNC\\nas\\share\\', 'Photos'],
])('Windows path %s', (path, parent, name) => {
  expect(windowsPaths.parent(path)).toBe(parent);
  expect(windowsPaths.name(path)).toBe(name);
  if (parent != null) expect(windowsPaths.join(parent, name)).toBe(path);
});

test('Windows ignores case', () => {
  expect(windowsPaths.same('C:\\Photos', 'c:\\photos')).toBe(true);
});

test('a name with a path in it is refused', () => {
  for (const name of ['', '.', '..', 'a/b', '../a', 'a\0']) {
    expect(() => posixPaths.join('/x', name)).toThrow('Not a file name');
    expect(() => windowsPaths.join('C:\\x', name)).toThrow('Not a file name');
  }
  for (const name of ['a\\b', 'C:', 'photo.jpg:stream']) expect(() => windowsPaths.join('C:\\x', name)).toThrow('Not a file name');
});
