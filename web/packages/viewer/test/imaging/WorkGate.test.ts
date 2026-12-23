import { expect, test } from 'vitest';
import { WorkGate } from '../../src/imaging/index.ts';

const pause = () => new Promise((resolve) => setTimeout(resolve, 1));

test('never runs more than the limit', async () => {
  const gate = new WorkGate(3);
  let [now, peak, total] = [0, 0, 0];
  await Promise.all(Array.from({ length: 40 }, () => gate.run(async () => {
    peak = Math.max(peak, ++now);
    total++;
    await pause();
    now--;
  })));
  expect([peak, total, gate.active, gate.waiting]).toEqual([3, 40, 0, 0]);
});

test('aborted waiters leave the queue', async () => {
  const gate = new WorkGate(1);
  let go = () => {};
  const running = gate.run(() => new Promise<void>((resolve) => (go = resolve)));
  await pause();
  const waiter = new AbortController();
  const waiting = gate.run(async () => 1, waiter.signal);
  expect(gate.waiting).toBe(1);
  waiter.abort();
  expect(await waiting).toBe(null);
  expect(gate.waiting).toBe(0);
  go();
  await running;
  expect(gate.active).toBe(0);
  expect(await gate.run(async () => 1, waiter.signal)).toBe(null);
});

test('the newest waiter goes first, also after one that failed', async () => {
  const gate = new WorkGate(1);
  const order: number[] = [];
  const failing = gate.run(async () => {
    await pause();
    throw new Error('no');
  });
  const others = [1, 2].map((n) => gate.run(async () => order.push(n)));
  await expect(failing).rejects.toThrow('no');
  await Promise.all(others);
  expect(order).toEqual([2, 1]);
});
