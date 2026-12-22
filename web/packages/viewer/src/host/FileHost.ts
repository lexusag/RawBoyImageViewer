import type { PathStyle } from './paths.ts';

/** Stops what was started; calling it again does nothing. */
export type Unsubscribe = () => void;

/** One thing in a folder, as the folder's own listing gives it: nothing was opened to find out. */
export interface FolderEntry {
  name: string;
  kind: 'file' | 'folder';
  /** Bytes; null for folders, and where the listing doesn't say (browsers): `stat` does. */
  size: number | null;
  /** When it last changed, in milliseconds since 1970; null as [size]. */
  modified: number | null;
  /** Only a placeholder is here (a cloud sync folder): reading the file downloads it. */
  onlineOnly: boolean;
  /** Hidden by the system, or a name starting with a dot. */
  hidden: boolean;
}

export interface FileStat {
  kind: 'file' | 'folder';
  /** Bytes; null for folders. */
  size: number | null;
  modified: number | null;
  onlineOnly: boolean;
}

/** A URL for one file; [release] it when done, for some hosts keep the file open until then. */
export interface FileUrl {
  url: string;
  release(): void;
}

export interface ReplaceOption {
  /** Overwrites a file that has the name already. Off: `exists`. A folder is never overwritten. */
  replace?: boolean;
}

/** What `restore` needs to bring a file back; only the host that made it knows what it says. */
export type RestoreToken = string & { readonly restoreToken: unique symbol };

export interface Recycled {
  /** Where it was. */
  path: string;
  token: RestoreToken;
}

/** Some may fail (open elsewhere) while others are in the bin already, so both are told. */
export interface RecycleResult {
  recycled: Recycled[];
  failed: { path: string; error: Error }[];
}

/**
 * Names in the watched folder that changed; one name is in one of the two sets. Both are empty when there are no names to
 * give, but the folder has to be listed again all the same: it was emptied, or is gone.
 */
export interface FileChange {
  /** Appeared, went or were renamed: the folder has to be listed again. */
  structural: ReadonlySet<string>;
  /** Still there, with new contents, or replaced by a file of the same name. */
  modified: ReadonlySet<string>;
}

export type PlaceKind = 'home' | 'pictures' | 'desktop' | 'downloads' | 'drive' | 'cloud' | 'network' | 'folder';

/** Somewhere to start browsing from. */
export interface Place {
  kind: PlaceKind;
  /** As the system calls it. */
  name: string;
  path: string;
}

/** What the app keeps on disk to be faster next time; each has its own folder. */
export type CacheKind = 'thumbnails' | 'previews' | 'analysis';

/** What this host can do. The methods of the rest reject with `unsupported`, so the buttons for them stay hidden. */
export interface FileHostCan {
  /** Write, copy, move and make folders. Single places may still refuse (`denied`). */
  write: boolean;
  /** Move and rename whole folders, not only files. */
  moveFolders: boolean;
  recycle: boolean;
  watch: boolean;
  reveal: boolean;
  cache: boolean;
}

/**
 * Files, for screens that run in a browser tab and in a desktop app. Paths are absolute and in the host's own [paths]
 * style. Every method rejects with a `HostError`.
 *
 * Listing and `stat` never read a file's contents: photo folders are often cloud sync folders, where reading an
 * online-only file downloads it.
 */
export interface FileHost {
  readonly can: Readonly<FileHostCan>;
  readonly paths: PathStyle;

  /** Everything in [folder], hidden things too, in no particular order. */
  listFolder(folder: string): Promise<FolderEntry[]>;
  stat(path: string): Promise<FileStat>;

  readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
  /** Up to [length] bytes from [start]; fewer, or none, where the file ends first. */
  readRange(path: string, start: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
  /** For `<img>` and `fetch`, which may ask for ranges. */
  fileUrl(path: string): Promise<FileUrl>;

  /**
   * Writes the whole file or, when it fails, leaves the old one as it was: a sync client or another app never sees half
   * of it. The folder must exist.
   */
  writeFileAtomic(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Moves or renames. A change of case only is a rename too. The target's folder must exist. */
  move(from: string, to: string, options?: ReplaceOption): Promise<void>;
  /** Copies a file, or a folder with everything in it. The target's folder must exist. */
  copy(from: string, to: string, options?: ReplaceOption): Promise<void>;
  /** Makes the folder and the ones above it; fine when it is there already. */
  mkdir(path: string): Promise<void>;

  /** Into the Recycle Bin. Never deletes for good: where there is no bin, a path fails with `noRecycleBin`. */
  recycle(paths: string[]): Promise<RecycleResult>;
  /** Out of the Recycle Bin, back to where it was or to [to]; `exists` when that name is taken now. */
  restore(token: RestoreToken, to?: string): Promise<void>;

  /**
   * Tells about changes to the things directly in [folder] (hidden ones left out), collected over a moment. The app's own
   * writes are among them. Resolves once it is watching.
   */
  watch(folder: string, onChange: (change: FileChange) => void): Promise<Unsubscribe>;

  places(): Promise<Place[]>;
  /** Shows the file in the system's file manager. */
  reveal(path: string): Promise<void>;
  /** The folder for [kind], made if needed. Anything in it may be gone next time. */
  cacheDir(kind: CacheKind): Promise<string>;
}
