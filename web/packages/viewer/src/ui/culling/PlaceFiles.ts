import type { FileHost } from '../../host/index.ts';
import { PhotoGroups } from '../../kit/index.ts';
import { eachOf } from '../eachOf.ts';
import { isInside } from '../paths.ts';
import { freeNames, namesIn, type MovedPhoto } from './FileMoves.ts';

export interface PlacedFiles {
  /** What arrived: a photo with its companions and sidecars, another file, or a folder. */
  readonly placed: readonly MovedPhoto[];
  /** How many of them are files (a photo's count as one), and folders. */
  readonly files: number;
  readonly folders: number;
  /** What stayed where it was. */
  readonly failed: number;
}

/**
 * Copies or moves [sources], files and folders from anywhere, into [folder], never over anything. A name that is taken gets a
 * number, "IMG_1 2.CR2", and a photo's files the same one, so that its sidecars keep matching.
 */
export async function placeFiles(host: FileHost, sources: readonly string[], folder: string, how: 'copy' | 'move'): Promise<PlacedFiles> {
  const { paths } = host;
  const kinds = new Map<string, 'file' | 'folder' | null>();
  await eachOf(sources, async (path) => void kinds.set(path, await host.stat(path).then((s) => s.kind, () => null)));
  const filesOf = new Map<string, string[]>();
  for (const path of sources) {
    const parent = paths.parent(path);
    if (kinds.get(path) === 'file' && parent !== null) filesOf.set(parent, [...(filesOf.get(parent) ?? []), paths.name(path)]);
  }

  const units: { from: string; stem: string; names: string[]; isFolder: boolean }[] = [];
  for (const path of sources) {
    const parent = paths.parent(path);
    if (kinds.get(path) !== 'folder' || parent === null || paths.same(path, folder) || isInside(folder, path, paths)) continue;
    units.push({ from: parent, stem: paths.name(path), names: [paths.name(path)], isFolder: true });
  }
  for (const [from, names] of filesOf) {
    const photos = PhotoGroups.group(names).map(({ stem, main, companions, sidecars }) => ({ stem, names: [main, ...companions, ...sidecars] }));
    const grouped = new Set(photos.flatMap((photo) => photo.names));
    const others = names.filter((name) => !grouped.has(name)).map((name) => ({ stem: PhotoGroups.stem(name), names: [name] }));
    units.push(...[...photos, ...others].map((unit) => ({ from, isFolder: false, ...unit })));
  }

  const placed: MovedPhoto[] = [];
  const taken = await namesIn(host, folder);
  const count = { files: 0, folders: 0, failed: sources.filter((path) => !kinds.get(path)).length };
  count.failed += sources.filter((path) => kinds.get(path) === 'folder').length - units.filter((unit) => unit.isFolder).length;
  for (const { from, stem, names, isFolder } of units) {
    const targets = freeNames(names, stem, taken, (k) => ` ${k + 1}`);
    const moves: { from: string; to: string }[] = [];
    try {
      for (const [i, name] of names.entries()) {
        const move = { from: paths.join(from, name), to: paths.join(folder, targets[i]) };
        await host[how](move.from, move.to);
        moves.push(move);
      }
      count[isFolder ? 'folders' : 'files']++;
    } catch {
      count.failed++;
      // Half a photo that moved goes back; half a copy is still a copy, and undone with the rest.
      if (how === 'move') {
        for (const move of moves.splice(0)) await host.move(move.to, move.from).catch(() => moves.push(move));
      }
    }
    if (moves.length > 0) placed.push({ stem, moves });
  }
  return { placed, ...count };
}
