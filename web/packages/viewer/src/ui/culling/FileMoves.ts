import { HostError, type FileHost, type RestoreToken } from '../../host/index.ts';
import { PhotoGroups } from '../../kit/index.ts';
import { BIN_FOLDER } from '../browser/FolderScanner.ts';

/** One file that went to another folder, or into the Recycle Bin, and how to get it back. */
export type FileMove = { readonly from: string } & ({ readonly to: string } | { readonly token: RestoreToken });

/** A photo's files: they move together or not at all, and come back together. */
export interface PhotoFiles {
  readonly stem: string;
  /** Without it, the photo isn't there. */
  readonly main: string;
  /** Its companions and sidecars. */
  readonly others: readonly string[];
}

export interface MovedPhoto {
  readonly stem: string;
  readonly moves: readonly FileMove[];
}

export interface MoveResult {
  readonly moved: MovedPhoto[];
  readonly refused: RefusedPhoto[];
}

/** A photo that stayed where it was, by its main file, and why. */
export interface RefusedPhoto {
  readonly main: string;
  readonly error: unknown;
}

const isMissing = (e: unknown) => e instanceof HostError && e.code === 'notFound';

/** The names in a folder, as names compare on Windows; none when it isn't there. */
export async function namesIn(host: FileHost, folder: string): Promise<Set<string>> {
  try {
    return new Set((await host.listFolder(folder)).map((e) => e.name.toLowerCase()));
  } catch (e) {
    if (isMissing(e)) return new Set();
    throw e;
  }
}

/**
 * [names] as they fit beside [taken]: one suffix for the whole photo when a name is taken, so its sidecars keep matching it.
 * They are taken from then on.
 */
export function freeNames(
  names: readonly string[], stem: string, taken: Set<string>, suffix = (k: number) => `-${k}`,
): string[] {
  for (let k = 0; ; k++) {
    const free = names.map((name) => (k === 0 ? name : PhotoGroups.withSuffix(name, stem, suffix(k))));
    if (free.some((name) => taken.has(name.toLowerCase()))) continue;
    for (const name of free) taken.add(name.toLowerCase());
    return free;
  }
}

/** Puts one file back. */
const back = (host: FileHost, move: FileMove, to = move.from) =>
  ('token' in move ? host.restore(move.token, to) : host.move(move.to, to));

/** Moves files with their companions and sidecars: into the folder's `_bin`, into the Recycle Bin, and back. */
export const FileMoves = {
  async toBin(host: FileHost, folder: string, photos: readonly PhotoFiles[]): Promise<MoveResult> {
    const { join } = host.paths;
    const bin = join(folder, BIN_FOLDER);
    const result: MoveResult = { moved: [], refused: [] };
    await host.mkdir(bin);
    const taken = await namesIn(host, bin);
    for (const { stem, main, others } of photos) {
      const names = [main, ...others];
      const targets = freeNames(names, stem, taken);
      const moves: FileMove[] = [];
      try {
        for (const [i, name] of names.entries()) {
          const move = { from: join(folder, name), to: join(bin, targets[i]) };
          try {
            await host.move(move.from, move.to);
            moves.push(move);
          } catch (e) {
            if (name === main || !isMissing(e)) throw e;
          }
        }
        result.moved.push({ stem, moves });
      } catch (e) {
        for (const move of moves) await back(host, move).catch(() => {});
        result.refused.push({ main, error: e });
      }
    }
    return result;
  },

  async recycle(host: FileHost, folder: string, photos: readonly PhotoFiles[]): Promise<MoveResult> {
    const result: MoveResult = { moved: [], refused: [] };
    // All at once: the system's bin takes much longer for one after another.
    const { recycled, failed } = await host.recycle(
      photos.flatMap(({ main, others }) => [main, ...others].map((name) => host.paths.join(folder, name))),
    );
    const tokens = new Map(recycled.map(({ path, token }) => [path, token]));
    const errors = new Map(failed.map(({ path, error }) => [path, error]));
    for (const { stem, main, others } of photos) {
      const paths = [main, ...others].map((name) => host.paths.join(folder, name));
      const moves = paths.flatMap((from) => {
        const token = tokens.get(from);
        return token === undefined ? [] : [{ from, token }];
      });
      const refused = paths.find((path, i) => errors.has(path) && (i === 0 || !isMissing(errors.get(path))));
      if (refused !== undefined) {
        for (const move of moves) await back(host, move).catch(() => {});
        result.refused.push({ main, error: errors.get(refused) });
      } else {
        result.moved.push({ stem, moves });
      }
    }
    return result;
  },

  /** Moves [photos] back into [folder], under other names where theirs are taken now. Gives how many files stayed away. */
  async moveBack(host: FileHost, folder: string, photos: readonly MovedPhoto[]): Promise<number> {
    const { join, name } = host.paths;
    const taken = await namesIn(host, folder);
    let failed = 0;
    for (const { stem, moves } of photos) {
      const targets = freeNames(moves.map((move) => name(move.from)), stem, taken);
      for (const [i, move] of moves.entries()) {
        await back(host, move, join(folder, targets[i])).catch(() => failed++);
      }
    }
    return failed;
  },

  /** What is in [folder]'s bin, as moves out of [folder]: the photos, and files left there without one. */
  async binContents(host: FileHost, folder: string): Promise<{ photos: MovedPhoto[]; rest: MovedPhoto[] }> {
    const { join } = host.paths;
    const bin = join(folder, BIN_FOLDER);
    const entries = await host.listFolder(bin).catch(() => []);
    const names = entries.filter((e) => e.kind === 'file' && !e.hidden).map((e) => e.name);
    const moved = (stem: string, files: readonly string[]) =>
      ({ stem, moves: files.map((file) => ({ from: join(folder, file), to: join(bin, file) })) });
    const groups = PhotoGroups.group(names).map((g) => ({ stem: g.stem, files: [g.main, ...g.companions, ...g.sidecars] }));
    const grouped = new Set(groups.flatMap((g) => g.files));
    return {
      photos: groups.map((g) => moved(g.stem, g.files)),
      rest: names.filter((n) => !grouped.has(n)).map((n) => moved(PhotoGroups.stem(n), [n])),
    };
  },
};
