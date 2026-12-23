import type { FileHost, PathStyle, SettingsStore } from '../../host/index.ts';
import { ExportOptions, type ExportItem } from '../../imaging/index.ts';
import type { CropRect } from '../../kit/index.ts';
import { BIN_FOLDER, FolderScanner, type BrowsePhoto } from '../browser/FolderScanner.ts';
import { savedJson, Keys } from '../settings.ts';

/** Where exports go: beside each photo, into a subfolder there, or all into one folder. */
export type ExportDestination =
  | { readonly kind: 'same' } | { readonly kind: 'sub'; readonly name: string } | { readonly kind: 'path'; readonly path: string };

/** Named settings for exports. */
export interface ExportPreset {
  readonly name: string;
  readonly options: ExportOptions;
  readonly destination: string;
}

/** What is exported: photos as they are shown, and everything in folders. */
export interface ExportRequest {
  readonly photos: readonly { readonly photo: BrowsePhoto; readonly orientation?: number; readonly crop?: CropRect }[];
  readonly folders: readonly string[];
}

const SAME: ExportDestination = { kind: 'same' };

export const ExportDestination = {
  /** As it is kept: "same", "sub:Export" or "path:D:\Exports". */
  text: (to: ExportDestination): string => (to.kind === 'same' ? 'same' : to.kind === 'sub' ? `sub:${to.name}` : `path:${to.path}`),

  from(text: string | undefined): ExportDestination {
    if (text?.startsWith('path:')) return { kind: 'path', path: text.slice(5) };
    const name = text?.startsWith('sub:') ? ExportDestination.folderName(text.slice(4)) : null;
    return name === null ? SAME : { kind: 'sub', name };
  },

  /** [typed] as a folder's name, or null when nothing of it can be one. */
  folderName(typed: string): string | null {
    const name = typed.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '-').replace(/^\s+|[\s.]+$/g, '');
    return name === '' ? null : name;
  },

  /** The folder a photo in [folder] is exported to. */
  folder: (to: ExportDestination, folder: string, paths: PathStyle): string =>
    (to.kind === 'path' ? to.path : to.kind === 'sub' ? paths.join(folder, to.name) : folder),
};

/** The settings of the last export and the presets. The crop and replacing originals are for one export only. */
export const ExportSettings = {
  options: (store: SettingsStore): ExportOptions => ExportOptions.from(savedJson(store, Keys.exportOptions)),

  remember(store: SettingsStore, options: ExportOptions, to: ExportDestination): void {
    store.set(Keys.exportOptions, JSON.stringify({ ...options, crop: null, replaceOriginals: false }));
    store.set(Keys.exportDestination, ExportDestination.text(to));
  },

  destination: (store: SettingsStore): ExportDestination => ExportDestination.from(store.string(Keys.exportDestination)),

  presets(store: SettingsStore): ExportPreset[] {
    const saved = savedJson(store, Keys.exportPresets);
    return (Array.isArray(saved) ? saved : []).flatMap((p: Partial<ExportPreset> | null) => (
      typeof p?.name === 'string' ? [{ name: p.name, options: ExportOptions.from(p.options), destination: String(p.destination) }] : []));
  },

  setPresets(store: SettingsStore, presets: readonly ExportPreset[]): void {
    store.set(Keys.exportPresets, JSON.stringify(presets.map((p) => ({ ...p, options: { ...p.options, replaceOriginals: false } }))));
  },
};

/** Subfolders are searched this deep. */
const DEEPEST = 8;

export interface FolderPhotos {
  /** Each with the folder it is in. */
  readonly photos: { readonly path: string; readonly folder: string }[];
  /** How many are only in the cloud: exporting them would download them all. */
  readonly onlineOnly: number;
}

/** Every photo in [folders] and their subfolders, one for a RAW + JPEG pair, videos left out. */
export async function photosInFolders(host: FileHost, folders: readonly string[], isWanted = () => true): Promise<FolderPhotos> {
  const photos: FolderPhotos['photos'] = [];
  let onlineOnly = 0;
  const visit = async (folder: string, depth: number) => {
    if (!isWanted() || host.paths.name(folder) === BIN_FOLDER) return;
    const contents = await FolderScanner.scan(host, folder).catch(() => null);
    for (const { path, type, onlineOnly: isAway } of contents?.photos ?? []) {
      if (type === 'video') continue;
      if (isAway) onlineOnly++;
      else photos.push({ path, folder });
    }
    if (depth < DEEPEST) for (const subfolder of contents?.subfolders ?? []) await visit(subfolder, depth + 1);
  };
  for (const folder of folders) await visit(folder, 0);
  return { photos, onlineOnly };
}

/** What [request] comes to: a file for each photo, once. */
export async function exportItems(
  host: FileHost, { photos, folders }: ExportRequest, to: ExportDestination, isWanted?: () => boolean,
): Promise<{ items: ExportItem[]; onlineOnly: number }> {
  const { paths } = host;
  const found = await photosInFolders(host, folders, isWanted);
  const items = [
    ...photos.map(({ photo: { path }, orientation, crop }) => ({ path, folder: paths.parent(path)!, orientation, crop })), ...found.photos,
  ].map(({ folder, ...item }): ExportItem => ({ ...item, destination: ExportDestination.folder(to, folder, paths) }));
  return { items: [...new Map(items.reverse().map((item) => [item.path, item])).values()].reverse(), onlineOnly: found.onlineOnly };
}
