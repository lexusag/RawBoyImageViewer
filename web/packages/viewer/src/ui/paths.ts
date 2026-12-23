import type { PathStyle } from '../host/index.ts';

/** Whether [path] is somewhere in [folder]. */
export function isInside(path: string, folder: string, paths: PathStyle): boolean {
  for (let at = paths.parent(path); at !== null; at = paths.parent(at)) if (paths.same(at, folder)) return true;
  return false;
}

/** Whether both are on the same drive (or share), where moving a file takes no copying. */
export function isSameDrive(a: string, b: string, paths: PathStyle): boolean {
  const top = (path: string): string => {
    const parent = paths.parent(path);
    return parent === null ? path : top(parent);
  };
  return paths.same(top(a), top(b));
}

/** The innermost folder that holds all of [folders], or is one of them; null when they share none. */
export function commonFolder(folders: readonly string[], paths: PathStyle): string | null {
  const [first, ...others] = folders;
  for (let at: string | null = first ?? null; at !== null; at = paths.parent(at)) {
    const holds = at;
    if (others.every((folder) => paths.same(folder, holds) || isInside(folder, holds, paths))) return at;
  }
  return null;
}
