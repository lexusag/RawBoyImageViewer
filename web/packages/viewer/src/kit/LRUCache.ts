interface Entry<Key, Value> {
  key: Key;
  value: Value;
  cost: number;
  /** The entry used just before this one, and just after. */
  older: Entry<Key, Value> | null;
  newer: Entry<Key, Value> | null;
}

/**
 * A least-recently-used cache limited by the total cost of its values (bytes, for images).
 *
 * Every use is O(1): the entries are linked in the order of their last use. A `Map`'s own order would do for that with less
 * code, but finding its first key walks over every key deleted before it, which took 12 µs an eviction at 20 000 entries.
 */
export class LRUCache<Key, Value> {
  readonly budget: number;
  private readonly entries = new Map<Key, Entry<Key, Value>>();
  private oldest: Entry<Key, Value> | null = null;
  private newest: Entry<Key, Value> | null = null;
  private total = 0;

  /** [dropped] is told about each value that leaves, for values whose memory has to be freed by hand (Swift needs none). */
  constructor(budget: number, private readonly dropped: (value: Value) => void = () => {}) {
    this.budget = budget;
  }

  get totalCost(): number {
    return this.total;
  }

  get count(): number {
    return this.entries.size;
  }

  /** The value for [key], now the most recent. */
  value(key: Key): Value | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry !== this.newest) {
      this.unlink(entry);
      this.append(entry);
    }
    return entry.value;
  }

  /** The value for [key] without changing the order. */
  peek(key: Key): Value | null {
    return this.entries.get(key)?.value ?? null;
  }

  contains(key: Key): boolean {
    return this.entries.has(key);
  }

  /**
   * Stores [value] as the most recent, then drops the least recent until the total is within the budget. The value just
   * stored is kept even when it alone is over the budget.
   */
  insert(key: Key, value: Value, cost: number): void {
    this.remove(key);
    const entry: Entry<Key, Value> = { key, value, cost, older: null, newer: null };
    this.entries.set(key, entry);
    this.total += cost;
    this.append(entry);
    while (this.total > this.budget && this.oldest && this.oldest !== entry) this.remove(this.oldest.key);
  }

  remove(key: Key): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.total -= entry.cost;
    this.unlink(entry);
    this.dropped(entry.value);
  }

  removeAll(): void {
    this.removeWhere(() => true);
  }

  removeWhere(wanted: (key: Key) => boolean): void {
    for (const key of [...this.entries.keys()]) if (wanted(key)) this.remove(key);
  }

  /** Makes [entry], which is not linked, the most recent. */
  private append(entry: Entry<Key, Value>): void {
    entry.older = this.newest;
    entry.newer = null;
    if (this.newest) this.newest.newer = entry;
    else this.oldest = entry;
    this.newest = entry;
  }

  private unlink({ older, newer }: Entry<Key, Value>): void {
    if (older) older.newer = newer;
    else this.oldest = newer;
    if (newer) newer.older = older;
    else this.newest = older;
  }
}
