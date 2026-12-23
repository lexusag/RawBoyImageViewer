import type { Unsubscribe } from './FileHost.ts';

/** One line of the file picker's type list. */
export interface FileFilter {
  /** "Photos" */
  name: string;
  /** Without dots: `['dng', 'cr3']`. */
  extensions: string[];
}

export interface Display {
  /** The same as long as the display stays connected. */
  id: string;
  name: string;
  /** Position and size on the desktop, in physical pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Physical pixels per CSS pixel. */
  scale: number;
}

/** The web view's graphics process ended: why, as WebView2 counts its reasons, and with what exit code. */
export interface GraphicsStop {
  readonly reason: number;
  readonly exitCode: number;
}

export interface ShellWindows {
  displays(): Promise<Display[]>;
  /** A display was connected, disconnected or changed. */
  onDisplaysChanged(callback: (displays: Display[]) => void): Unsubscribe;
  /** Fills the display the window is on, over the taskbar and without a frame. */
  enterFullScreen(): Promise<void>;
  /** Back to the window's size and place from before. */
  leaveFullScreen(): Promise<void>;
  isFullScreen(): Promise<boolean>;
}

/** Asked before the app closes while something would be lost. */
export interface QuitQuestion {
  /** "2 exports are still running." */
  message: string;
  /** "Quit Anyway" */
  confirmLabel: string;
}

/** A line of the menu bar. An `&` in a label goes before the letter that Alt picks it with. */
export type MenuEntry =
  | { label: string; items: MenuEntry[] }
  | {
      id: string;
      label: string;
      /** The keys beside it, only shown: "Ctrl+O". Whoever sets the menu handles them, as all keys. */
      keys?: string;
      /** On unless said otherwise. */
      enabled?: boolean;
      /** A tick that can come and go; without it, the line has none. */
      checked?: boolean;
    }
  | { separator: true };

/** What changed about the menu's commands, by id. */
export type MenuChanges = Record<string, { enabled?: boolean; checked?: boolean }>;

/** A program that opens files; its [id] is the shell's own. */
export interface App {
  readonly id: string;
  readonly name: string;
}

/** Files being dragged over the window, from here or from other programs. */
export type FileDrag =
  | { readonly kind: 'over' | 'drop'; readonly paths: readonly string[]; readonly x: number; readonly y: number; readonly copies: boolean }
  | { readonly kind: 'leave' };

/** What this shell can do. The methods of the rest reject with `unsupported`. */
export interface ShellHostCan {
  pickFolder: boolean;
  copyFiles: boolean;
  pasteFiles: boolean;
  dragFiles: boolean;
  openFiles: boolean;
  share: boolean;
  progress: boolean;
  menu: boolean;
  notify: boolean;
}

/** Everything around the files: pickers, the clipboard, windows, the taskbar. Rejects with a `HostError`, as `FileHost`. */
export interface ShellHost {
  readonly can: Readonly<ShellHostCan>;

  // The pickers give paths the `FileHost` beside this one understands, and null (or none) when cancelled.
  /** A folder to browse. */
  pickFolder(): Promise<string | null>;
  pickFiles(filters: FileFilter[], options?: { multiple?: boolean }): Promise<string[]>;
  /** A folder to write to, offered apart from [pickFolder] so each remembers its own last place. */
  pickSaveFolder(): Promise<string | null>;

  /** Opens a web page in the user's browser; `invalid` for anything but https. */
  openExternal(url: string): Promise<void>;
  /** Puts the files themselves on the clipboard, to paste into a folder or a message. */
  copyFilesToClipboard(paths: string[]): Promise<void>;
  /** The files on the clipboard; none when there is something else. */
  filesOnClipboard(): Promise<string[]>;
  share(paths: string[]): Promise<void>;

  /** Opens files with the programs they belong to. Programs and scripts are refused: `denied`. */
  openFiles(paths: string[]): Promise<void>;
  /** The programs that offer to open files such as [path]. */
  appsFor(path: string): Promise<App[]>;
  /** Opens files with one of those programs; with null, the first of them with one the user chooses. */
  openFilesWith(paths: string[], app: string | null): Promise<void>;

  /** Drags files out of the window, while the mouse button is down. Resolves when they were dropped, or not. */
  dragFiles(paths: string[]): Promise<void>;
  /**
   * Files are dragged over the window, or dropped on it: where, in CSS pixels, and whether Ctrl is held. While there is a
   * callback, drops no longer come through [onOpenPaths].
   */
  onFileDrag(callback: (drag: FileDrag) => void): Unsubscribe;

  /**
   * Progress on the app's taskbar button, 0 to 1; null takes it away. Meanwhile the computer doesn't go to sleep by itself,
   * and signing out says what it would interrupt.
   */
  setProgress(fraction: number | null): Promise<void>;
  notify(title: string, body: string): Promise<void>;

  /** The menu bar, in place of the one before; empty for none. [onCommand] gets the id of what was chosen. */
  setMenu(menu: MenuEntry[], onCommand: (id: string) => void): Promise<void>;
  updateMenu(changes: MenuChanges): Promise<void>;

  readonly windows: ShellWindows;

  /** Little memory is left on the computer: let go of what can be loaded again. Told again while it lasts. */
  onLowMemory(callback: () => void): Unsubscribe;
  /** The graphics stopped. They start again by themselves, and so does what draws with them. */
  onGraphicsStopped(callback: (stop: GraphicsStop) => void): Unsubscribe;

  /**
   * Paths to open: from the command line, "Open with", a second start of the app or a drop on the window. Those that came
   * before the first callback was set are kept for it.
   *
   * [options] are the command line's `--name value value`, by name; values that are files or folders are whole paths. A call
   * may have only options.
   */
  onOpenPaths(callback: (paths: string[], options: Record<string, string[]>) => void): Unsubscribe;
  /**
   * Called when the app is about to close, one guard at a time. It can finish its work first (pending sidecars); the app
   * closes when it resolves to null, and asks the user when it resolves to a question, or rejects.
   */
  confirmQuit(guard: () => Promise<QuitQuestion | null>): Unsubscribe;
}
