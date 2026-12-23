import { useSyncExternalStore } from 'react';
import type { Unsubscribe } from '../host/index.ts';

/** State that screens show: `@Observable` of the Mac app. Its methods call [changed]; components read it with `useObserved`. */
export class Observable {
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private told = true;

  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): number => this.version;

  /** Something a screen shows is different now. However often in one go, the listeners hear once. */
  protected changed(): void {
    this.version++;
    if (!this.told) return;
    this.told = false;
    queueMicrotask(() => {
      this.told = true;
      for (const listener of [...this.listeners]) listener();
    });
  }
}

/** [model], and the component is drawn again whenever it changes. */
export function useObserved<T extends Observable>(model: T): T {
  useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
  return model;
}
