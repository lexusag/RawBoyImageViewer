import type { App, FileDrag, QuitQuestion, ShellHost, ShellWindows } from '../../src/host/ShellHost.ts';

const never = () => () => {};

/** A shell without a system around it: it notes what it is asked to do, and picks what it is told to. */
export class FakeShell implements ShellHost {
  readonly can = {
    pickFolder: true, copyFiles: true, pasteFiles: true, dragFiles: true, openFiles: true, share: false, progress: true, menu: false, notify: false,
  };
  clipboard: string[] = [];
  /** What the next picker answers. */
  picked: string | null = null;
  apps: App[] = [];
  readonly opened: { readonly paths: readonly string[]; readonly app?: string | null }[] = [];
  readonly dragged: (readonly string[])[] = [];
  readonly progress: (number | null)[] = [];
  readonly guards = new Set<() => Promise<QuitQuestion | null>>();
  /** Where files that are dragged over the window are told of. */
  onDrag: ((drag: FileDrag) => void) | null = null;

  readonly windows: ShellWindows = {
    displays: async () => [], onDisplaysChanged: never, enterFullScreen: async () => {}, leaveFullScreen: async () => {},
    isFullScreen: async () => false,
  };

  pickFolder = async () => this.picked;
  pickSaveFolder = async () => this.picked;
  pickFiles = async () => [];
  openExternal = async () => {};
  copyFilesToClipboard = async (paths: string[]) => void (this.clipboard = paths);
  filesOnClipboard = async () => this.clipboard;
  share = async () => {};
  openFiles = async (paths: string[]) => void this.opened.push({ paths });
  appsFor = async () => this.apps;
  openFilesWith = async (paths: string[], app: string | null) => void this.opened.push({ paths, app });
  dragFiles = async (paths: string[]) => void this.dragged.push(paths);
  setProgress = async (fraction: number | null) => void this.progress.push(fraction);
  notify = async () => {};
  setMenu = async () => {};
  updateMenu = async () => {};
  onOpenPaths = never;
  onLowMemory = never;
  onGraphicsStopped = never;

  onFileDrag(callback: (drag: FileDrag) => void) {
    this.onDrag = callback;
    return () => void (this.onDrag = null);
  }

  confirmQuit(guard: () => Promise<QuitQuestion | null>) {
    this.guards.add(guard);
    return () => void this.guards.delete(guard);
  }
}
