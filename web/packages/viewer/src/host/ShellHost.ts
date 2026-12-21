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

/** What this shell can do. The methods of the rest reject with `unsupported`. */
export interface ShellHostCan {
  pickFolder: boolean;
  copyFiles: boolean;
  share: boolean;
  progress: boolean;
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
  share(paths: string[]): Promise<void>;

  /** Progress on the app's taskbar button, 0 to 1; null takes it away. */
  setProgress(fraction: number | null): Promise<void>;
  notify(title: string, body: string): Promise<void>;

  readonly windows: ShellWindows;

  /**
   * Paths to open: from the command line, "Open with", a second start of the app or a drop on the window. Those that came
   * before the first callback was set are kept for it.
   */
  onOpenPaths(callback: (paths: string[]) => void): Unsubscribe;
  /**
   * Called when the app is about to close, one guard at a time. It can finish its work first (pending sidecars); the app
   * closes when it resolves to null, and asks the user when it resolves to a question.
   */
  confirmQuit(guard: () => Promise<QuitQuestion | null>): Unsubscribe;
}
