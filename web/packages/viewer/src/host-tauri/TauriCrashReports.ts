import type { CrashReports } from '../host/CrashReports.ts';
import { commandsOf } from './commands.ts';

const call = commandsOf('rawboy-shell');

/** One that comes back with every frame isn't written down every time. */
const MOST_ERRORS = 20;
/** Chrome's way of saying that a size changed while sizes were being told: nothing is wrong. */
const HARMLESS = /^ResizeObserver loop/;

/** `CrashReports` of the Windows app (`windows/crates/rawboy-shell/src/crash.rs`), which itself writes down when the page is gone. */
export class TauriCrashReports implements CrashReports {
  private readonly told = new Set<string>();

  note(step: string): void {
    void call('crash_note', { text: step }).catch(() => {});
  }

  error(what: string, detail: string): void {
    if (this.told.has(detail) || this.told.size >= MOST_ERRORS) return;
    this.told.add(detail);
    void call('crash_error', { what, detail }).catch(() => {});
  }

  unseen(): Promise<string | null> {
    return call('crash_summary');
  }

  markSeen(): Promise<void> {
    return call('crash_seen');
  }

  report(): Promise<{ path: string; text: string }> {
    return call('crash_report');
  }

  /** From now on, errors that nothing in the page catches are written down. */
  catchErrors(page: Pick<Window, 'addEventListener'> = window): void {
    page.addEventListener('error', (e) => HARMLESS.test(e.message) || this.error('An error in the page', textOf(e.error ?? e.message)));
    page.addEventListener('unhandledrejection', (e) => this.error('Work in the page failed', textOf(e.reason)));
  }
}

/** With where it happened: Chrome's stacks begin with the error itself. */
function textOf(error: unknown): string {
  return error instanceof Error ? error.stack ?? String(error) : String(error);
}
