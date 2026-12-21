import { HostError } from './HostError.ts';

/**
 * How a host writes paths. Code above the host never takes a path apart itself: Windows' separators, drives and
 * network shares differ from the browser's made-up paths.
 */
export interface PathStyle {
  /** The path of [name] inside [folder]; throws `invalid` when [name] isn't a single name. */
  join(folder: string, name: string): string;
  /** The folder [path] is in, or null at the top (`/`, `C:\`, `\\server\share`). */
  parent(path: string): string | null;
  /** The last part: a file's or folder's name, or the whole of a top folder. */
  name(path: string): string;
  /** Whether both name the same place, as far as the text tells (Windows ignores case). */
  same(a: string, b: string): boolean;
}

function checkedName(name: string, separators: RegExp): string {
  if (name === '' || name === '.' || name === '..' || name.includes('\0') || separators.test(name)) {
    throw new HostError('invalid', `Not a file name: ${JSON.stringify(name)}`);
  }
  return name;
}

/** `/folder/name`: the browser host's paths. */
export const posixPaths: PathStyle = {
  join: (folder, name) => (folder.endsWith('/') ? folder : `${folder}/`) + checkedName(name, /\//),
  parent(path) {
    const at = path.lastIndexOf('/');
    if (path === '/' || at < 0) return null;
    return at === 0 ? '/' : path.slice(0, at);
  },
  name: (path) => path.slice(path.lastIndexOf('/') + 1) || path,
  same: (a, b) => a === b,
};

/** `C:\`, `\\server\share` or `\\?\C:\`, with the separator behind it if there is one. */
const WINDOWS_TOP = /^(?:\\\\\?\\)?(?:[a-z]:\\|(?:UNC\\|\\\\)[^\\]+\\[^\\]+\\?)/i;

/** `C:\folder\name` and `\\server\share\folder\name`. */
export const windowsPaths: PathStyle = {
  join: (folder, name) => (folder.endsWith('\\') ? folder : `${folder}\\`) + checkedName(name, /[\\/:]/),
  parent(path) {
    const top = WINDOWS_TOP.exec(path)?.[0] ?? '';
    if (path.length <= top.length) return null;
    return path.slice(0, Math.max(path.lastIndexOf('\\'), top.length));
  },
  name(path) {
    const top = WINDOWS_TOP.exec(path)?.[0] ?? '';
    return path.length <= top.length ? path : path.slice(Math.max(path.lastIndexOf('\\') + 1, top.length));
  },
  same: (a, b) => a.toLowerCase() === b.toLowerCase(),
};
