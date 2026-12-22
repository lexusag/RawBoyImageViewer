/** What a command answers for bytes it left in shared memory: `SharedRef` in `windows/crates/rawboy-host`. */
export interface SharedRef {
  id: number;
  length: number;
}

interface SharedBufferEvent extends Event {
  additionalData?: { rawboyShared?: number };
  getBuffer(): ArrayBuffer;
}

/** `window.chrome.webview`, which only WebView2 has. */
export interface WebView2 {
  addEventListener(type: 'sharedbufferreceived', listener: (event: SharedBufferEvent) => void): void;
  releaseBuffer(buffer: ArrayBuffer): void;
}

/**
 * Large results of the app's commands (`SharedBytes` in `windows/crates/rawboy-host`), without a copy: the page sees the
 * memory they were written into. Make one per page, before the first such command: what comes earlier is lost.
 */
export class SharedBuffers {
  /** Here before anyone took them. */
  private readonly arrived = new Map<number, ArrayBuffer>();
  /** Taken before they were here: the command's answer and its bytes travel apart. */
  private readonly awaited = new Map<number, (buffer: ArrayBuffer) => void>();

  constructor(private readonly webview: WebView2 = webview2()) {
    webview.addEventListener('sharedbufferreceived', (event) => {
      const id = event.additionalData?.rawboyShared;
      if (id === undefined) return;
      const buffer = event.getBuffer();
      const take = this.awaited.get(id);
      if (take) take(buffer);
      else this.arrived.set(id, buffer);
      this.awaited.delete(id);
    });
  }

  /** The bytes a command answered with [ref], once. [release] them as soon as they are used up. */
  async take({ id }: SharedRef): Promise<ArrayBuffer> {
    const buffer = this.arrived.get(id);
    this.arrived.delete(id);
    return buffer ?? new Promise((resolve) => this.awaited.set(id, resolve));
  }

  /**
   * Frees the memory now rather than when it is collected, which can take long: to the page it looks like a few bytes.
   * [buffer] is empty afterwards.
   */
  release(buffer: ArrayBuffer): void {
    this.webview.releaseBuffer(buffer);
  }
}

function webview2(): WebView2 {
  const { chrome } = globalThis as { chrome?: { webview?: WebView2 } };
  if (!chrome?.webview) throw new Error('Shared memory needs WebView2');
  return chrome.webview;
}
