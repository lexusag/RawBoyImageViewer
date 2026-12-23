import { expect, test } from 'vitest';
import { LRUCache } from '../../src/kit/index.ts';

const filled = <K>(budget: number, ...entries: [key: K, cost: number][]) => {
  const cache = new LRUCache<K, number>(budget);
  entries.forEach(([key, cost], i) => cache.insert(key, i, cost));
  return cache;
};
const kept = <K>(cache: LRUCache<K, number>, keys: K[]) => keys.filter((key) => cache.contains(key));

test('evicts the least recent over budget', () => {
  const cache = filled(10, ['a', 4], ['b', 4]);
  expect(cache.value('a')).toBe(0); // "b" is now the least recent
  cache.insert('c', 3, 4);
  expect(kept(cache, ['a', 'b', 'c'])).toEqual(['a', 'c']);
  expect(cache.totalCost).toBe(8);
});

test('keeps an oversized new value', () => {
  const cache = filled(10, ['a', 4], ['big', 50]);
  expect(cache.count).toBe(1);
  expect(cache.contains('big')).toBe(true);
});

test('replacing updates the cost', () => {
  const cache = filled(10, ['a', 4], ['a', 6]);
  expect(cache.totalCost).toBe(6);
  expect(cache.peek('a')).toBe(1);
});

test('many touches keep the order', () => {
  const keys = Array.from({ length: 100 }, (_, i) => i);
  const cache = filled(100, ...keys.map((key): [number, number] => [key, 1]));
  for (let n = 0; n < 1000; n++) for (let i = 0; i < 50; i++) cache.value(i); // 50 to 99 are the least recent
  cache.insert(1000, 0, 10); // over by 10: 50 to 59 go
  expect(kept(cache, keys)).toEqual(keys.filter((i) => i < 50 || i >= 60));
  expect(cache.totalCost).toBe(100);
});

test('removed keys are not evicted twice', () => {
  const cache = filled(8, ['a', 4], ['b', 4]);
  cache.remove('a');
  cache.insert('a', 3, 4);
  cache.insert('c', 4, 4); // over: "b" is the least recent
  expect(kept(cache, ['a', 'b', 'c'])).toEqual(['a', 'c']);
  expect(cache.totalCost).toBe(8);
});

test('peeking changes nothing, and an empty cache works again', () => {
  const cache = filled(8, ['a', 4], ['b', 4]);
  cache.peek('a');
  cache.insert('c', 2, 4);
  expect(kept(cache, ['a', 'b', 'c'])).toEqual(['b', 'c']);
  cache.removeAll();
  expect([cache.count, cache.totalCost, cache.value('b')]).toEqual([0, 0, null]);
  cache.insert('d', 1, 4);
  cache.remove('d');
  cache.remove('d');
  cache.insert('e', 5, 4);
  expect([cache.count, cache.totalCost, cache.value('e')]).toEqual([1, 4, 5]);
});

test('does what a plain list of keys does, whatever the order of uses', () => {
  const cache = new LRUCache<number, number>(40);
  let list: { key: number; value: number; cost: number }[] = []; // least recent first
  let seed = 7;
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  for (let step = 0; step < 20_000; step++) {
    const key = random(30);
    const old = list.find((e) => e.key === key);
    const without = list.filter((e) => e.key !== key);
    const action = random(5);
    if (action === 0) {
      cache.remove(key);
      list = without;
    } else if (action < 3) {
      expect(cache.value(key)).toBe(old?.value ?? null);
      list = old ? [...without, old] : without;
    } else {
      const entry = { key, value: step, cost: random(9) };
      cache.insert(key, entry.value, entry.cost);
      list = [...without, entry];
      while (list.length > 1 && list.reduce((sum, e) => sum + e.cost, 0) > 40) list.shift();
    }
    expect([cache.count, cache.totalCost]).toEqual([list.length, list.reduce((sum, e) => sum + e.cost, 0)]);
  }
  expect(list.map((e) => cache.peek(e.key))).toEqual(list.map((e) => e.value));
});

test('tells about every value that leaves', () => {
  const left: string[] = [];
  const cache = new LRUCache<string, string>(10, (value) => left.push(value));
  for (const key of ['a', 'b', 'c']) cache.insert(key, key.toUpperCase(), 4);
  cache.insert('b', 'B2', 4);
  expect(left).toEqual(['A', 'B']);
  cache.removeWhere((key) => key === 'c');
  cache.removeAll();
  expect(left).toEqual(['A', 'B', 'C', 'B2']);
  expect([cache.count, cache.totalCost]).toEqual([0, 0]);
});
