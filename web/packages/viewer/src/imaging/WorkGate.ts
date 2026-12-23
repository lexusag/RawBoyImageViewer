/**
 * Lets at most [limit] jobs run at once; the rest wait, newest first (a grid being scrolled wants the cells in view now, not
 * the ones it passed), and a waiter whose signal is aborted leaves the queue.
 */
export class WorkGate {
  private running = 0;
  private readonly waiters: { go: () => void }[] = [];

  constructor(private readonly limit: number) {}

  /** Runs [work] in a slot; null when [signal] was aborted before there was one. */
  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (!(await this.acquire(signal))) return null;
    try {
      return await work();
    } finally {
      this.release();
    }
  }

  /** Jobs running now. */
  get active(): number {
    return this.running;
  }

  /** Jobs waiting. */
  get waiting(): number {
    return this.waiters.length;
  }

  private async acquire(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (this.running < this.limit) {
      this.running++;
      return true;
    }
    return new Promise((resolve) => {
      const waiter = {
        go: () => {
          signal?.removeEventListener('abort', leave);
          resolve(true);
        },
      };
      const leave = () => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        resolve(false);
      };
      signal?.addEventListener('abort', leave, { once: true });
      this.waiters.push(waiter);
    });
  }

  private release() {
    const next = this.waiters.pop();
    if (next) next.go(); // the slot passes on
    else this.running--;
  }
}
