import type { FileHost, FolderEntry } from '../../host/index.ts';
import { PhotoFileType, PhotoGroups, type PhotoGroup } from '../../kit/index.ts';

/** One photo in the browser: a RAW + JPEG pair is one, shown from its main file (the raw). */
export interface BrowsePhoto {
  /** Its main file's name. */
  readonly id: string;
  readonly path: string;
  readonly group: PhotoGroup;
  readonly type: PhotoFileType;
  readonly size: number | null;
  /** Milliseconds since 1970. */
  readonly modified: number | null;
  /** A cloud placeholder: reading it downloads it, so only opening it does. */
  readonly onlineOnly: boolean;
  /** When it was shot, else the file's date, as an EXIF date; null until it was read. */
  readonly date: string | null;
}

export interface FolderContents {
  photos: BrowsePhoto[];
  /** The visible subfolders' paths, without the bin, by name. */
  subfolders: string[];
}

/** The subfolder rejects are moved into, as RawBoy Browser does. Never shown. */
export const BIN_FOLDER = '_bin';

const collator = new Intl.Collator(undefined, { numeric: true });

const visible = (entry: FolderEntry) => !entry.hidden;
const isSubfolder = (entry: FolderEntry) => entry.kind === 'folder' && visible(entry) && entry.name !== BIN_FOLDER;

function subfoldersOf(host: FileHost, folder: string, entries: FolderEntry[]): string[] {
  return entries.filter(isSubfolder).map((e) => e.name).sort(collator.compare).map((name) => host.paths.join(folder, name));
}

/** A folder's photos and subfolders. Reads directory entries only, never what is in a file. */
export const FolderScanner = {
  async scan(host: FileHost, folder: string): Promise<FolderContents> {
    const entries = await host.listFolder(folder);
    const files = new Map(entries.filter((e) => e.kind === 'file' && visible(e)).map((e) => [e.name, e]));
    const photos = PhotoGroups.group([...files.keys()]).map(async (group): Promise<BrowsePhoto> => {
      const file = files.get(group.main)!;
      const path = host.paths.join(folder, group.main);
      // Browsers' listings don't say sizes and dates.
      const { size, modified } = file.size === null ? await host.stat(path).catch(() => file) : file;
      return {
        id: group.main, path, group, type: PhotoFileType.of(group.main)!, size, modified, onlineOnly: file.onlineOnly, date: null,
      };
    });
    return { photos: await Promise.all(photos), subfolders: subfoldersOf(host, folder, entries) };
  },

  async subfolders(host: FileHost, folder: string): Promise<string[]> {
    return subfoldersOf(host, folder, await host.listFolder(folder));
  },
};
