import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import type {
  CacheKind, FileChange, FileHost, FileHostCan, FileStat, FileUrl, FolderEntry, Place, RecycleResult, ReplaceOption,
  RestoreToken, Unsubscribe,
} from '../host/FileHost.ts';
import { HostError, type HostErrorCode } from '../host/HostError.ts';
import { checkRange } from '../host/MemoryFileHost.ts';
import { windowsPaths } from '../host/paths.ts';

/** How Rust says that something failed. */
interface Failure {
  code: HostErrorCode;
  message: string;
}

/**
 * Files in the Windows app: every method is a command of the Tauri plugin `rawboy-host` (`windows/crates/rawboy-host`).
 * The app adds the plugin, gives the window `rawboy-host:default`, and its CSP lets `http://ipc.localhost` into
 * `connect-src` and `http://rbfile.localhost` ([fileUrl]) into `connect-src` and `img-src`.
 */
export class TauriFileHost implements FileHost {
  readonly can: Readonly<FileHostCan> = {
    write: true, moveFolders: true, recycle: true, watch: true, reveal: true, cache: true,
  };
  readonly paths = windowsPaths;

  listFolder(folder: string): Promise<FolderEntry[]> {
    return call('list_folder', { folder });
  }

  stat(path: string): Promise<FileStat> {
    return call('stat', { path });
  }

  async readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await call<ArrayBuffer>('read_file', { path }));
  }

  async readRange(path: string, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    checkRange(start, length);
    return new Uint8Array(await call<ArrayBuffer>('read_range', { path, start, length }));
  }

  async fileUrl(path: string): Promise<FileUrl> {
    // An `<img>` can't say why it failed, so the usual reasons are found out here.
    const { kind } = await this.stat(path);
    if (kind === 'folder') throw new HostError('wrongKind', `${path} is a folder`);
    return { url: convertFileSrc(path, 'rbfile'), release: () => {} };
  }

  writeFileAtomic(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    // The bytes travel as they are; a header takes only ASCII.
    return call('write_file_atomic', bytes, { path: encodeURIComponent(path) });
  }

  move(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    return call('move_to', { from, to, replace });
  }

  copy(from: string, to: string, { replace = false }: ReplaceOption = {}): Promise<void> {
    return call('copy', { from, to, replace });
  }

  mkdir(path: string): Promise<void> {
    return call('make_folder', { path });
  }

  async recycle(paths: string[]): Promise<RecycleResult> {
    const results = await call<{ token: RestoreToken | null; error: Failure | null }[]>('recycle', { paths });
    const all: RecycleResult = { recycled: [], failed: [] };
    results.forEach(({ token, error }, i) => {
      if (token !== null) all.recycled.push({ path: paths[i], token });
      else all.failed.push({ path: paths[i], error: hostError(error) });
    });
    return all;
  }

  restore(token: RestoreToken, to?: string): Promise<void> {
    return call('restore', { token, to });
  }

  async watch(folder: string, onChange: (change: FileChange) => void): Promise<Unsubscribe> {
    let watching = true;
    const channel = new Channel<{ structural: string[]; modified: string[] }>(({ structural, modified }) => {
      // One may be on its way when the caller stops.
      if (watching) onChange({ structural: new Set(structural), modified: new Set(modified) });
    });
    const id = await call<number>('watch', { folder, onChange: channel });
    return () => {
      if (!watching) return;
      watching = false;
      void call('unwatch', { id });
    };
  }

  places(): Promise<Place[]> {
    return call('places');
  }

  reveal(path: string): Promise<void> {
    return call('reveal', { path });
  }

  cacheDir(kind: CacheKind): Promise<string> {
    return call('cache_folder', { kind });
  }
}

async function call<T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>) {
  try {
    return await invoke<T>(`plugin:rawboy-host|${command}`, args, headers && { headers });
  } catch (e) {
    throw hostError(e);
  }
}

/** Tauri's own refusals (a command the window may not use) are plain text. */
function hostError(error: unknown): HostError {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const { code, message } = error as Failure;
    return new HostError(code, message);
  }
  return new HostError('io', String(error));
}
