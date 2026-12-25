/**
 * Which files the viewer shows, by extension (case-insensitive). `raw`: a camera raw; TIFF-based raws (DNG, NEF, ARW…)
 * are raws, not TIFFs. `display`: a file that is already a picture (JPEG, HEIC, PNG, TIFF…). `video`: shown in the
 * browser with a still as its thumbnail, opened in the default player.
 */
export type PhotoFileType = 'raw' | 'display' | 'video';

/** [name]'s extension in lower case, without the dot. A leading dot doesn't start one; '' when there is none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** RawBoy's list (`RAW_ACCEPT` in RawBoy's web/src/ui/common/files.ts): keep them the same. */
const rawExtensions: ReadonlySet<string> = new Set([
  '3fr', 'arw', 'cr2', 'cr3', 'crw', 'dcr', 'dng', 'erf', 'fff', 'iiq', 'kdc', 'mos', 'mrw', 'nef', 'nrw',
  'orf', 'pef', 'raf', 'raw', 'rw2', 'rwl', 'sr2', 'srf', 'srw', 'x3f',
]);

const displayExtensions: ReadonlySet<string> = new Set([
  'avif', 'heic', 'heif', 'jpeg', 'jpg', 'jxl', 'png', 'tif', 'tiff', 'webp',
]);

const videoExtensions: ReadonlySet<string> = new Set(['avi', 'm4v', 'mkv', 'mov', 'mp4', 'mts', 'm2ts', 'rbraw', 'webm']);

export const PhotoFileType = {
  rawExtensions,
  displayExtensions,
  videoExtensions,

  /** The type of a file named [fileName], or null when the viewer doesn't show it. */
  of(fileName: string): PhotoFileType | null {
    const extension = extensionOf(fileName);
    if (rawExtensions.has(extension)) return 'raw';
    if (displayExtensions.has(extension)) return 'display';
    if (videoExtensions.has(extension)) return 'video';
    return null;
  },
};
