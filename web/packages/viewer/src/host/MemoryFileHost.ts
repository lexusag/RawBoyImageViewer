import type {
  CacheKind, FileChange, FileHost, FileHostCan, FileStat, FileUrl, FolderEntry, Place, RecycleResult, ReplaceOption, RestoreToken,
  Unsubscribe,
} from './FileHost.ts';
import { HostError } from './HostError.ts';
import { posixPaths, windowsPaths, type PathStyle } from './paths.ts';

export interface MemoryOptions {
  /** Windows' paths, and names that differ only in case are the same file. */
  windows?: boolean;
  /** Takes abilities away, to test screens on a host without them. */
  can?: Partial<FileHostCan>;
}

interface Node {
  /** As it was written, whatever the case it is looked up with. */
  path: string;
  /** null for a folder. */
  bytes: Uint8Array<ArrayBuffer> | null;
  modified: number;
  onlineOnly: boolean;
}

/** A disk in memory, for tests. It starts with one empty folder, [root]. */
export class MemoryFileHost implements FileHost {
  readonly can: Readonly<FileHostCan>;
  readonly paths: PathStyle;
  readonly root: string;
  /** Every file whose contents were read, in order: for tests that nothing reads an online-only file. */
  readonly reads: string[] = [];
  private readonly nodes = new Map<string, Node>();
  private readonly bin = new Map<RestoreToken, { path: string; nodes: Node[] }>();
  private readonly watchers = new Set<{ folder: string; pending: Map<string, 'structural' | 'modified'>; send: (c: FileChange) => void }>();
  private readonly windows: boolean;
  private tokens = 0;

  constructor({ windows = false, can }: MemoryOptions = {}) {
    this.windows = windows;
    this.paths = windows ? windowsPaths : posixPaths;
    this.root = windows ? 'C:\\' : '/';
    this.can = { write: true, moveFolders: true, recycle: true, watch: true, reveal: false, cache: true, ...can };
    this.put(this.root, null);
  }

  /** Makes [path] a cloud placeholder, until it is read. */
  setOnlineOnly(path: string) {
    this.file(path).onlineOnly = true;
  }

  async listFolder(folder: string): Promise<FolderEntry[]> {
    return this.children(this.folder(folder).path).map((n) => {
      const name = this.paths.name(n.path);
      return { name, hidden: name.startsWith('.'), ...describe(n) };
    });
  }

  async stat(path: string): Promise<FileStat> {
    return describe(this.node(path));
  }

  async readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.read(path).slice();
  }

  async readRange(path: string, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    checkRange(start, length);
    return this.read(path).slice(start, start + length);
  }

  async fileUrl(path: string): Promise<FileUrl> {
    const url = URL.createObjectURL(new Blob([this.read(path)]));
    return { url, release: () => URL.revokeObjectURL(url) };
  }

  async writeFileAtomic(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    this.need('write');
    const old = this.nodes.get(this.key(path));
    if (old && !old.bytes) throw new HostError('wrongKind', `${path} is a folder`);
    this.folderOf(path);
    this.put(old?.path ?? path, bytes.slice());
    this.changed(path, old ? 'modified' : 'structural');
  }

  async move(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    this.need('write');
    const source = this.node(from);
    if (!source.bytes) this.need('moveFolders');
    this.checkTarget(source, to, replace);
    const nodes = this.take(source);
    this.place(nodes, source.path, to);
    this.changed(from, 'structural');
    this.changed(to, 'structural');
  }

  async copy(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    this.need('write');
    const source = this.node(from);
    if (this.key(from) === this.key(to)) throw new HostError('exists', `${to} is the same file`);
    this.checkTarget(source, to, replace);
    const nodes = this.subtree(source).map((n) => ({ ...n, bytes: n.bytes?.slice() ?? null }));
    this.place(nodes, source.path, to);
    this.changed(to, 'structural');
  }

  async mkdir(path: string): Promise<void> {
    this.need('write');
    const there = this.nodes.get(this.key(path));
    if (there) {
      if (there.bytes) throw new HostError('wrongKind', `${path} is a file`);
      return;
    }
    const parent = this.paths.parent(path);
    if (parent == null) throw new HostError('notFound', `${path} doesn't exist`);
    await this.mkdir(parent);
    this.put(this.paths.join(parent, this.paths.name(path)), null);
    this.changed(path, 'structural');
  }

  async recycle(paths: string[]): Promise<RecycleResult> {
    this.need('recycle');
    const result: RecycleResult = { recycled: [], failed: [] };
    for (const path of paths) {
      try {
        const node = this.node(path);
        if (this.paths.parent(node.path) == null) throw new HostError('denied', `${path} can't be deleted`);
        const token = `bin-${this.tokens++}` as RestoreToken;
        this.bin.set(token, { path: node.path, nodes: this.take(node) });
        this.changed(path, 'structural');
        result.recycled.push({ path, token });
      } catch (error) {
        result.failed.push({ path, error: error as Error });
      }
    }
    return result;
  }

  async restore(token: RestoreToken, to?: string): Promise<void> {
    this.need('recycle');
    const item = this.bin.get(token);
    if (!item) throw new HostError('notFound', 'No longer in the bin');
    const target = to ?? item.path;
    this.folderOf(target);
    if (this.nodes.has(this.key(target))) throw new HostError('exists', `${target} already exists`);
    this.bin.delete(token);
    this.place(item.nodes, item.path, target);
    this.changed(target, 'structural');
  }

  async watch(folder: string, onChange: (change: FileChange) => void): Promise<Unsubscribe> {
    this.need('watch');
    const watcher = { folder: this.folder(folder).path, pending: new Map(), send: onChange };
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  async places(): Promise<Place[]> {
    return [{ kind: 'drive', name: this.paths.name(this.root), path: this.root }];
  }

  async reveal(_path: string): Promise<void> {
    throw new HostError('unsupported', 'A disk in memory has no file manager');
  }

  async cacheDir(kind: CacheKind): Promise<string> {
    this.need('cache');
    const path = this.paths.join(this.paths.join(this.root, '.cache'), kind);
    if (!this.nodes.has(this.key(path))) {
      this.put(this.paths.parent(path)!, null);
      this.put(path, null);
    }
    return path;
  }

  private need(what: keyof FileHostCan) {
    if (!this.can[what]) throw new HostError('unsupported', `This host can't do that (${what})`);
  }

  private key(path: string): string {
    return this.windows ? path.toLowerCase() : path;
  }

  private put(path: string, bytes: Node['bytes']) {
    this.nodes.set(this.key(path), { path, bytes, modified: Date.now(), onlineOnly: false });
  }

  private node(path: string): Node {
    const node = this.nodes.get(this.key(path));
    if (!node) throw new HostError('notFound', `${path} doesn't exist`);
    return node;
  }

  private file(path: string): Node & { bytes: Uint8Array<ArrayBuffer> } {
    const node = this.node(path);
    if (!node.bytes) throw new HostError('wrongKind', `${path} is a folder`);
    return node as Node & { bytes: Uint8Array<ArrayBuffer> };
  }

  private folder(path: string): Node {
    const node = this.node(path);
    if (node.bytes) throw new HostError('wrongKind', `${path} is a file`);
    return node;
  }

  /** The folder [path] is in, which must exist. */
  private folderOf(path: string): Node {
    const parent = this.paths.parent(path);
    if (parent == null) throw new HostError('invalid', `Not a file's path: ${path}`);
    return this.folder(parent);
  }

  private read(path: string): Uint8Array<ArrayBuffer> {
    const node = this.file(path);
    node.onlineOnly = false;
    this.reads.push(node.path);
    return node.bytes;
  }

  private children(folder: string): Node[] {
    return [...this.nodes.values()].filter((n) => {
      const parent = this.paths.parent(n.path);
      return parent != null && this.key(parent) === this.key(folder);
    });
  }

  /** [node] and everything below it. */
  private subtree(node: Node): Node[] {
    return [node, ...(node.bytes ? [] : this.children(node.path).flatMap((n) => this.subtree(n)))];
  }

  private take(node: Node): Node[] {
    const nodes = this.subtree(node);
    for (const n of nodes) this.nodes.delete(this.key(n.path));
    return nodes;
  }

  private place(nodes: Node[], from: string, to: string) {
    for (const n of nodes) {
      const path = to + n.path.slice(from.length);
      this.nodes.set(this.key(path), { ...n, path });
    }
  }

  private checkTarget(source: Node, to: string, replace: boolean) {
    let above: string | null = this.folderOf(to).path;
    for (; above != null; above = this.paths.parent(above)) {
      if (this.key(above) === this.key(source.path)) throw new HostError('invalid', `${to} is inside ${source.path}`);
    }
    const there = this.nodes.get(this.key(to));
    if (there && there !== source && !(replace && there.bytes && source.bytes)) throw new HostError('exists', `${to} already exists`);
  }

  private changed(path: string, kind: 'structural' | 'modified') {
    const name = this.paths.name(path);
    const parent = this.paths.parent(path);
    if (parent == null || name.startsWith('.')) return;
    for (const w of this.watchers) {
      if (this.key(w.folder) !== this.key(parent)) continue;
      if (!w.pending.size) setTimeout(() => this.flush(w));
      if (kind === 'structural' || !w.pending.has(name)) w.pending.set(name, kind);
    }
  }

  private flush(w: { pending: Map<string, 'structural' | 'modified'>; send: (c: FileChange) => void }) {
    const names = (kind: string) => new Set([...w.pending].filter(([, k]) => k === kind).map(([name]) => name));
    const change = { structural: names('structural'), modified: names('modified') };
    w.pending.clear();
    if ([...this.watchers].some((x) => x === w)) w.send(change);
  }
}

function describe(n: Node): FileStat {
  return { kind: n.bytes ? 'file' : 'folder', size: n.bytes?.length ?? null, modified: n.modified, onlineOnly: n.onlineOnly };
}

/** Throws `invalid` unless both are whole numbers from 0 up. */
export function checkRange(start: number, length: number) {
  if (![start, length].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new HostError('invalid', `Not a range: ${length} bytes from ${start}`);
  }
}
