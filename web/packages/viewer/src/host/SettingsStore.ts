import type { Unsubscribe } from './FileHost.ts';

export type SettingValue = string | number | boolean | SettingValue[] | { [key: string]: SettingValue };

/**
 * Where the screens keep their personal choices (sort, sizes, favourites, the last folder...): `ViewerSettingsStore`
 * of the Mac app. A value of another type than asked for counts as not set.
 */
export interface SettingsStore {
  get(key: string): SettingValue | undefined;
  string(key: string): string | undefined;
  strings(key: string): string[] | undefined;
  /** false when not set. */
  bool(key: string): boolean;
  /** 0 when not set. */
  number(key: string): number;
  /** Keeps [value]; undefined forgets it. */
  set(key: string, value: SettingValue | undefined): void;
  /** Hears about every change made through this store, with its key. */
  onChange(callback: (key: string) => void): Unsubscribe;
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** `localStorage`, or null where the browser refuses it. */
function browserStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Settings as JSON in `localStorage`, with [prefix] in front of every key, so two hosts on one origin don't share them.
 * Where nothing can be stored they last as long as the page.
 */
export class LocalStorageSettings implements SettingsStore {
  readonly prefix: string;
  private readonly storage: KeyValueStorage | null;
  /** What storage refused to take (full, or none): undefined = forgotten. */
  private readonly unsaved = new Map<string, SettingValue | undefined>();
  private readonly listeners = new Set<(key: string) => void>();

  constructor(prefix = '', storage: KeyValueStorage | null = browserStorage()) {
    this.prefix = prefix;
    this.storage = storage;
  }

  get(key: string): SettingValue | undefined {
    if (this.unsaved.has(key)) return this.unsaved.get(key);
    try {
      const text = this.storage?.getItem(this.prefix + key);
      return text == null ? undefined : ((JSON.parse(text) as SettingValue | null) ?? undefined);
    } catch {
      return undefined; // not ours, or damaged
    }
  }

  string(key: string): string | undefined {
    const value = this.get(key);
    return typeof value === 'string' ? value : undefined;
  }

  strings(key: string): string[] | undefined {
    const value = this.get(key);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
  }

  bool(key: string): boolean {
    return this.get(key) === true;
  }

  number(key: string): number {
    const value = this.get(key);
    return typeof value === 'number' ? value : 0;
  }

  set(key: string, value: SettingValue | undefined) {
    try {
      if (!this.storage) throw new Error('no storage');
      if (value === undefined) this.storage.removeItem(this.prefix + key);
      else this.storage.setItem(this.prefix + key, JSON.stringify(value));
      this.unsaved.delete(key);
    } catch {
      this.unsaved.set(key, value);
    }
    for (const listener of [...this.listeners]) listener(key);
  }

  onChange(callback: (key: string) => void): Unsubscribe {
    // Wrapped, so the same function can listen twice and each stops on its own.
    const listener = (key: string) => callback(key);
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
