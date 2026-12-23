const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** [bytes] as the Mac writes file sizes: thousands, whole KB, one decimal for MB and two from GB on. */
function fileSize(bytes: number): string {
  if (bytes === 0) return 'Zero KB';
  if (bytes < 1000) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  const rounded = (unit: number) => Number((bytes / 1000 ** unit).toFixed(Math.min(unit - 1, 2)));
  let unit = 1;
  // Rounding can reach the next unit: 999 999 bytes are 1 MB, not 1000 KB.
  while (unit < UNITS.length - 1 && rounded(unit) >= 1000) unit++;
  return `${rounded(unit).toLocaleString('en', { maximumFractionDigits: 2 })} ${UNITS[unit]}`;
}

const counted = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * The browser's selection counter: "3 files, 1 folder selected · 2.5 MB". Folders are only named when some are selected,
 * and the total size is shown when at least one file is selected.
 */
export const SelectionSummary = {
  fileSize,
  /** "1 photo", "2 photos" */
  counted,

  text(selected: { files: number; folders: number; bytes?: number | null }): string {
    const { files, folders, bytes } = selected;
    const parts: string[] = [];
    if (files > 0 || folders === 0) parts.push(counted(files, 'file'));
    if (folders > 0) parts.push(counted(folders, 'folder'));
    const summary = `${parts.join(', ')} selected`;
    return files > 0 && bytes != null ? `${summary} · ${fileSize(bytes)}` : summary;
  },
};
