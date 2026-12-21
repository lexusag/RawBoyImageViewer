import { expect, test } from 'vitest';
import { LocalStorageSettings } from '../src/host/index.ts';

function storage(full = false) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError');
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key),
  };
}

test('keeps values of every kind under its prefix', () => {
  const store = storage();
  const settings = new LocalStorageSettings('desktop.', store);
  settings.set('sort', 'date');
  settings.set('size', 1.5);
  settings.set('autoAdvance', true);
  settings.set('favourites', ['C:\\a', 'C:\\b']);
  expect([...store.items.keys()]).toEqual(['desktop.sort', 'desktop.size', 'desktop.autoAdvance', 'desktop.favourites']);

  const again = new LocalStorageSettings('desktop.', store);
  expect(again.string('sort')).toBe('date');
  expect(again.number('size')).toBe(1.5);
  expect(again.bool('autoAdvance')).toBe(true);
  expect(again.strings('favourites')).toEqual(['C:\\a', 'C:\\b']);
  expect(new LocalStorageSettings('', store).get('sort')).toBeUndefined();
});

test('what is not set, or of another kind, reads as nothing', () => {
  const store = storage();
  const settings = new LocalStorageSettings('', store);
  expect([settings.string('x'), settings.strings('x'), settings.bool('x'), settings.number('x')]).toEqual([undefined, undefined, false, 0]);
  settings.set('x', [1, 'a']);
  expect([settings.string('x'), settings.strings('x'), settings.bool('x'), settings.number('x')]).toEqual([undefined, undefined, false, 0]);
  store.items.set('x', '{damaged');
  expect(settings.get('x')).toBeUndefined();
  settings.set('x', 'a');
  settings.set('x', undefined);
  expect(store.items.size).toBe(0);
});

test('tells about changes until stopped', () => {
  const settings = new LocalStorageSettings('', storage());
  const heard: string[] = [];
  const stop = settings.onChange((key) => heard.push(key));
  settings.set('a', 1);
  stop();
  settings.set('b', 1);
  expect(heard).toEqual(['a']);
});

test('without room or storage, values last as long as the store', () => {
  for (const settings of [new LocalStorageSettings('', storage(true)), new LocalStorageSettings('', null)]) {
    settings.set('a', 1);
    expect(settings.number('a')).toBe(1);
    settings.set('a', undefined);
    expect(settings.get('a')).toBeUndefined();
  }
});
