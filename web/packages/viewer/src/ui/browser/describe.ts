import type { BrowsePhoto } from './FolderScanner.ts';
import { SelectionSummary } from '../../kit/index.ts';

/** "2024-05-01 12:30"; "…" until the date is read. */
export const dateText = (date: string | null) =>
  date === null ? '…' : date.slice(0, 16).replace(/^(\d{4}):(\d\d):/, '$1-$2-');

export function kindText({ id, type, group }: BrowsePhoto): string {
  if (type === 'raw') return group.companions.length === 0 ? 'RAW' : 'RAW + JPEG';
  return id.slice(id.lastIndexOf('.') + 1).toUpperCase();
}

export const sizeText = ({ size }: BrowsePhoto) => (size === null ? '' : SelectionSummary.fileSize(size));
