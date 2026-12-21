import type {
  CacheKind, FileHost, FileHostCan, FileStat, FileUrl, FolderEntry, Place, RecycleResult, ReplaceOption, Unsubscribe,
} from './FileHost.ts';
import { HostError, type HostErrorCode } from './HostError.ts';
import { checkRange } from './MemoryFileHost.ts';
import { posixPaths } from './paths.ts';

/** Chrome's rename; not in the standard yet, and not for every folder. */
type Movable = FileSystemFileHandle & { move?: (folder: FileSystemDirectoryHandle, name: string) => Promise<void> };

/** A folder the user let the page into, or files they picked one by one (no folder access: Safari, Firefox). */
type Root = FileSystemDirectoryHandle | Map<string, File>;

const CODES: Record<string, HostErrorCode> = {
  NotFoundError: 'notFound',
  TypeMismatchError: 'wrongKind',
  NotAllowedError: 'denied',
  SecurityError: 'denied',
  NoModificationAllowedError: 'busy',
};

/** Runs [work] and turns the browser's errors into `HostError`s about [path]. */
async function about<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof HostError) throw e;
    // A TypeError is how a browser refuses a name it doesn't allow.
    const code = e instanceof TypeError ? 'invalid' : (CODES[(e as Error)?.name] ?? 'io');
    throw new HostError(code, `${path}: ${(e as Error)?.message ?? e}`, { cause: e });
  }
}

/**
 * Files in a browser tab, through File System Access. A page has no disk paths, so each folder or set of files the user
 * gave it becomes a top folder here: `/Holiday/IMG_1.CR3`.
 */
export class BrowserFileHost implements FileHost {
  readonly paths = posixPaths;
  readonly can: Readonly<FileHostCan> = {
    write: true,
    moveFolders: false,
    recycle: false,
    watch: false,
    reveal: false,
    cache: typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function',
  };
  private readonly roots = new Map<string, Root>();
  /** Folders of the page's own storage, kept out of [places]. */
  private readonly caches = new Set<string>();

  /** Adds a folder the user picked or dropped and returns its path; the same folder keeps the path it has. */
  async addFolder(handle: FileSystemDirectoryHandle): Promise<string> {
    for (const [name, root] of this.roots) {
      if (!(root instanceof Map) && (await root.isSameEntry(handle))) return `/${name}`;
    }
    return this.addRoot(handle.name, handle);
  }

  /** Adds picked files as a folder called [name] that can only be read; a second file of one name replaces the first. */
  addFiles(files: Iterable<File>, name = 'Picked files'): string {
    return this.addRoot(name, new Map([...files].map((f) => [f.name, f])));
  }

  /** The handle behind a folder's path, to keep it for the next visit. */
  async folderHandle(path: string): Promise<FileSystemDirectoryHandle> {
    return about(path, () => this.folder(path));
  }

  /** The browser's own `File`, which isn't read until something asks for its contents. */
  async file(path: string): Promise<File> {
    return about(path, async () => {
      const { root, names } = this.split(path);
      if (!(root instanceof Map)) return (await this.fileHandle(path)).getFile();
      if (!names.length) throw new HostError('wrongKind', `${path} is a folder`);
      const file = names.length === 1 ? root.get(names[0]) : undefined;
      if (!file) throw new HostError('notFound', `${path} doesn't exist`);
      return file;
    });
  }

  /** The browser lists names only: asking each file for its size and date takes seconds in a big folder. */
  async listFolder(folder: string): Promise<FolderEntry[]> {
    const entry = (name: string, kind: FolderEntry['kind'], file?: File): FolderEntry => ({
      name, kind, size: file?.size ?? null, modified: file?.lastModified ?? null, onlineOnly: false, hidden: name.startsWith('.'),
    });
    return about(folder, async () => {
      const { root, names } = this.split(folder);
      if (root instanceof Map) {
        if (names.length) throw new HostError(root.has(names[0]) ? 'wrongKind' : 'notFound', `${folder} is not a folder`);
        return [...root].map(([name, file]) => entry(name, 'file', file));
      }
      const entries: FolderEntry[] = [];
      for await (const h of (await this.folder(folder)).values()) entries.push(entry(h.name, h.kind === 'file' ? 'file' : 'folder'));
      return entries;
    });
  }

  async stat(path: string): Promise<FileStat> {
    try {
      const file = await this.file(path);
      return { kind: 'file', size: file.size, modified: file.lastModified, onlineOnly: false };
    } catch (e) {
      if ((e as HostError).code !== 'wrongKind') throw e;
      return { kind: 'folder', size: null, modified: null, onlineOnly: false };
    }
  }

  async readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const file = await this.file(path);
    return about(path, async () => new Uint8Array(await file.arrayBuffer()));
  }

  async readRange(path: string, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    checkRange(start, length);
    const file = await this.file(path);
    return about(path, async () => new Uint8Array(await file.slice(start, start + length).arrayBuffer()));
  }

  async fileUrl(path: string): Promise<FileUrl> {
    const url = URL.createObjectURL(await this.file(path));
    return { url, release: () => URL.revokeObjectURL(url) };
  }

  async writeFileAtomic(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    await about(path, async () => {
      const { folder, name } = await this.target(path);
      await write(folder, name, new Blob([bytes]));
    });
  }

  async move(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    await about(from, async () => {
      if ((await this.stat(from)).kind === 'folder') throw new HostError('unsupported', "The browser can't move folders");
      const source = await this.target(from);
      const target = await this.target(to);
      const handle: Movable = await source.folder.getFileHandle(source.name);
      if (from === to) return;
      const same = await this.checkFree(target, handle, replace);
      if (handle.move) {
        try {
          await handle.move(target.folder, target.name);
          return;
        } catch (e) {
          // Not for this folder: copied below, unless that would be the file itself.
          if (same) throw e;
        }
      }
      // Another case of the same name on a disk that ignores case: copying and removing would lose the file.
      if (same) throw new HostError('unsupported', "The browser can't change only the case of a name");
      const file = await handle.getFile();
      const copied = await write(target.folder, target.name, file);
      if ((await copied.getFile()).size !== file.size) throw new HostError('io', `${from} wasn't copied completely`);
      await source.folder.removeEntry(source.name);
    });
  }

  async copy(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    await about(from, async () => {
      if (`${to}/`.startsWith(`${from}/`)) throw new HostError(from === to ? 'exists' : 'invalid', `${to} is ${from} or inside it`);
      const target = await this.target(to);
      if ((await this.stat(from)).kind === 'file') {
        const { root } = this.split(from);
        const same = await this.checkFree(target, root instanceof Map ? null : await this.fileHandle(from), replace);
        if (same) throw new HostError('exists', `${to} is the same file`);
        await write(target.folder, target.name, await this.file(from));
        return;
      }
      await this.checkFree(target, null, false);
      await this.mkdir(to);
      for (const { name } of await this.listFolder(from)) await this.copy(this.paths.join(from, name), this.paths.join(to, name));
    });
  }

  async mkdir(path: string): Promise<void> {
    await about(path, async () => {
      const { root, names } = this.split(path);
      if (root instanceof Map) {
        if (names.length) throw readOnly(path);
        return;
      }
      let folder = root;
      for (const name of names) folder = await folder.getDirectoryHandle(name, { create: true });
    });
  }

  async recycle(): Promise<RecycleResult> {
    throw new HostError('unsupported', 'The browser has no Recycle Bin');
  }

  async restore(): Promise<void> {
    throw new HostError('unsupported', 'The browser has no Recycle Bin');
  }

  async watch(): Promise<Unsubscribe> {
    throw new HostError('unsupported', "The browser can't watch a folder");
  }

  async reveal(): Promise<void> {
    throw new HostError('unsupported', "The browser can't open the file manager");
  }

  /** The folders and files given to the page so far. */
  async places(): Promise<Place[]> {
    return [...this.roots.keys()].filter((name) => !this.caches.has(name)).map((name) => ({ kind: 'folder', name, path: `/${name}` }));
  }

  async cacheDir(kind: CacheKind): Promise<string> {
    if (!this.can.cache) throw new HostError('unsupported', 'The browser has no storage for this page');
    return about(kind, async () => {
      const storage = await navigator.storage.getDirectory();
      const path = await this.addFolder(await storage.getDirectoryHandle(`cache-${kind}`, { create: true }));
      this.caches.add(this.paths.name(path));
      return path;
    });
  }

  private addRoot(name: string, root: Root): string {
    let free = name;
    for (let k = 2; this.roots.has(free); k++) free = `${name} (${k})`;
    this.roots.set(free, root);
    return `/${free}`;
  }

  private split(path: string): { root: Root; names: string[] } {
    const [empty, top, ...names] = path.split('/');
    if (empty !== '' || !top || names.some((n) => n === '' || n === '.' || n === '..')) throw new HostError('invalid', `Not a path here: ${path}`);
    const root = this.roots.get(top);
    if (!root) throw new HostError('notFound', `${path} doesn't exist`);
    return { root, names };
  }

  private async folder(path: string): Promise<FileSystemDirectoryHandle> {
    const { root, names } = this.split(path);
    if (root instanceof Map) throw readOnly(path);
    let folder = root;
    for (const name of names) folder = await folder.getDirectoryHandle(name);
    return folder;
  }

  private async fileHandle(path: string): Promise<FileSystemFileHandle> {
    const parent = this.paths.parent(path);
    if (parent == null || parent === '/') throw new HostError('wrongKind', `${path} is a folder`);
    return (await this.folder(parent)).getFileHandle(this.paths.name(path));
  }

  /** Where a file of path [path] goes: its folder, which must exist and take changes, and its name. */
  private async target(path: string): Promise<{ folder: FileSystemDirectoryHandle; name: string }> {
    const parent = this.paths.parent(path);
    if (parent == null || parent === '/') throw new HostError('invalid', `Not a file's path: ${path}`);
    return { folder: await this.folder(parent), name: this.paths.name(path) };
  }

  /**
   * Throws `exists` when the target's name is taken: by a folder, or by a file unless [replace]. True when it is taken by
   * [source] itself, under another case.
   */
  private async checkFree(
    { folder, name }: { folder: FileSystemDirectoryHandle; name: string }, source: FileSystemFileHandle | null, replace: boolean,
  ): Promise<boolean> {
    let there: FileSystemFileHandle;
    try {
      there = await folder.getFileHandle(name);
    } catch (e) {
      const error = (e as Error)?.name;
      if (error === 'NotFoundError') return false;
      if (error === 'TypeMismatchError') throw new HostError('exists', `${name} already exists`);
      throw e;
    }
    if (source && (await there.isSameEntry(source))) return true;
    if (!replace) throw new HostError('exists', `${name} already exists`);
    return false;
  }
}

const readOnly = (path: string) => new HostError('denied', `${path}: picked files can only be read`);

/** The browser writes to a temporary file and puts it in place on close, so the old contents stay if this fails. */
async function write(folder: FileSystemDirectoryHandle, name: string, contents: Blob): Promise<FileSystemFileHandle> {
  let isNew = false;
  const handle = await folder.getFileHandle(name).catch((e) => {
    if ((e as Error)?.name !== 'NotFoundError') throw e;
    isNew = true;
    return folder.getFileHandle(name, { create: true });
  });
  try {
    const stream = await handle.createWritable();
    // Closes the stream at the end, or aborts it.
    await contents.stream().pipeTo(stream);
  } catch (e) {
    // Making the handle made an empty file.
    if (isNew) await folder.removeEntry(name).catch(() => {});
    throw e;
  }
  return handle;
}
