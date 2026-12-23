import { Channel } from '@tauri-apps/api/core';
import type { Unsubscribe } from '../host/FileHost.ts';
import { HostError } from '../host/HostError.ts';
import type {
  App, Display, FileDrag, FileFilter, GraphicsStop, MenuChanges, MenuEntry, QuitQuestion, ShellHost, ShellHostCan, ShellWindows,
} from '../host/ShellHost.ts';
import { commandsOf } from './commands.ts';

const call = commandsOf('rawboy-shell');

interface Open {
  paths: string[];
  options: Record<string, string[]>;
}

/** What Rust tells on its own account: `Event` in `windows/crates/rawboy-shell/src/lib.rs`. */
type ShellEvent =
  | ({ kind: 'open' } & Open)
  | { kind: 'menu'; id: string }
  | { kind: 'displays'; displays: Display[] }
  | ({ kind: 'drag' } & (
    | { phase: 'over'; paths: string[] | null; x: number; y: number; copies: boolean; dropped: boolean }
    | { phase: 'leave' }
  ))
  | { kind: 'lowMemory' }
  | ({ kind: 'graphicsStopped' } & GraphicsStop)
  | { kind: 'closing' };

type OpenCallback = (paths: string[], options: Record<string, string[]>) => void;
type QuitGuard = () => Promise<QuitQuestion | null>;

/**
 * What is around the photos in the Windows app, by the Tauri plugin `rawboy-shell` (`windows/crates/rawboy-shell`). The app
 * adds it, names its window `main` and gives it `rawboy-shell:default`. Make only one, early: until then the window closes
 * without asking.
 */
export class TauriShellHost implements ShellHost {
  readonly can: Readonly<ShellHostCan> = {
    pickFolder: true, copyFiles: true, pasteFiles: true, dragFiles: true, openFiles: true, share: false, progress: true, notify: true, menu: true,
  };

  /** Set while nobody listens for paths. */
  private waiting: Open[] = [];
  private readonly openCallbacks = new Set<OpenCallback>();
  private readonly dragCallbacks = new Set<(drag: FileDrag) => void>();
  /** What is over the window now: told only when it comes in. */
  private dragged: string[] = [];
  private readonly displayCallbacks = new Set<(displays: Display[]) => void>();
  private readonly memoryCallbacks = new Set<() => void>();
  private readonly graphicsCallbacks = new Set<(stop: GraphicsStop) => void>();
  private readonly quitGuards = new Set<QuitGuard>();
  private onCommand: (id: string) => void = () => {};
  private quitting = false;

  constructor() {
    void call('connect', { page: new Channel<ShellEvent>((event) => this.hear(event)) });
  }

  private hear(event: ShellEvent): void {
    switch (event.kind) {
      case 'open':
        if (this.openCallbacks.size === 0) this.waiting.push(event);
        for (const callback of this.openCallbacks) callback(event.paths, event.options);
        break;
      case 'menu':
        this.onCommand(event.id);
        break;
      case 'displays':
        for (const callback of this.displayCallbacks) callback(event.displays);
        break;
      case 'drag': {
        if (event.phase === 'leave') return this.tellDrag({ kind: 'leave' });
        const { x, y, copies, dropped } = event;
        this.dragged = event.paths ?? this.dragged;
        if (this.dragCallbacks.size === 0) {
          if (dropped) this.hear({ kind: 'open', paths: this.dragged, options: {} });
          return;
        }
        this.tellDrag({ kind: dropped ? 'drop' : 'over', paths: this.dragged, x: x / devicePixelRatio, y: y / devicePixelRatio, copies });
        break;
      }
      case 'lowMemory':
        for (const callback of this.memoryCallbacks) callback();
        break;
      case 'graphicsStopped':
        for (const callback of this.graphicsCallbacks) callback(event);
        break;
      case 'closing':
        void this.quit();
        break;
    }
  }

  private tellDrag(drag: FileDrag) {
    for (const callback of this.dragCallbacks) callback(drag);
  }

  private async quit() {
    // Rust lets a window close whose page doesn't answer.
    await call('closing');
    if (this.quitting) return;
    this.quitting = true;
    try {
      for (const guard of [...this.quitGuards]) {
        const question = await guard().catch((e: unknown): QuitQuestion => ({
          message: e instanceof Error ? e.message : String(e),
          confirmLabel: 'Quit Anyway',
        }));
        if (question && !(await call<boolean>('ask_quit', { ...question }))) return;
      }
      await call('quit');
    } finally {
      this.quitting = false;
    }
  }

  async pickFolder(): Promise<string | null> {
    return (await call<string[]>('pick', { picker: { kind: 'folder' } }))[0] ?? null;
  }

  pickFiles(filters: FileFilter[], { multiple = false } = {}): Promise<string[]> {
    return call('pick', { picker: { kind: 'files', filters, multiple } });
  }

  async pickSaveFolder(): Promise<string | null> {
    return (await call<string[]>('pick', { picker: { kind: 'saveFolder' } }))[0] ?? null;
  }

  openExternal(url: string): Promise<void> {
    return call('open_external', { url });
  }

  copyFilesToClipboard(paths: string[]): Promise<void> {
    return call('copy_files', { paths });
  }

  filesOnClipboard(): Promise<string[]> {
    return call('files_on_clipboard');
  }

  openFiles(paths: string[]): Promise<void> {
    return call('open_files', { paths });
  }

  appsFor(path: string): Promise<App[]> {
    return call('apps_for', { path });
  }

  openFilesWith(paths: string[], app: string | null): Promise<void> {
    return call('open_files_with', { paths, app });
  }

  dragFiles(paths: string[]): Promise<void> {
    return call('drag_files', { paths });
  }

  onFileDrag(callback: (drag: FileDrag) => void): Unsubscribe {
    return listen(this.dragCallbacks, callback);
  }

  async share(): Promise<void> {
    throw new HostError('unsupported', 'The Windows app has no Share yet');
  }

  setProgress(fraction: number | null): Promise<void> {
    return call('set_progress', { fraction });
  }

  notify(title: string, body: string): Promise<void> {
    return call('notify', { title, body });
  }

  async setMenu(menu: MenuEntry[], onCommand: (id: string) => void): Promise<void> {
    await call('set_menu', { menu });
    this.onCommand = onCommand;
  }

  updateMenu(changes: MenuChanges): Promise<void> {
    return call('update_menu', { changes });
  }

  readonly windows: ShellWindows = {
    displays: () => call('displays'),
    onDisplaysChanged: (callback) => listen(this.displayCallbacks, callback),
    enterFullScreen: () => call('set_full_screen', { on: true }),
    leaveFullScreen: () => call('set_full_screen', { on: false }),
    isFullScreen: () => call('is_full_screen'),
  };

  onOpenPaths(callback: OpenCallback): Unsubscribe {
    const stop = listen(this.openCallbacks, callback);
    for (const { paths, options } of this.waiting.splice(0)) callback(paths, options);
    return stop;
  }

  onLowMemory(callback: () => void): Unsubscribe {
    return listen(this.memoryCallbacks, callback);
  }

  onGraphicsStopped(callback: (stop: GraphicsStop) => void): Unsubscribe {
    return listen(this.graphicsCallbacks, callback);
  }

  confirmQuit(guard: QuitGuard): Unsubscribe {
    return listen(this.quitGuards, guard);
  }
}

function listen<T>(all: Set<T>, one: T): Unsubscribe {
  all.add(one);
  return () => void all.delete(one);
}
