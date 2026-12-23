import { SelectionSummary, type Rating } from '../../kit/index.ts';
import { spokenRating } from '../culling/describe.ts';
import type { GridEntry } from './BrowserModel.ts';
import type { BrowsePhoto } from './FolderScanner.ts';

/** "2024-05-01 12:30"; "…" until the date is read. */
export const dateText = (date: string | null) =>
  date === null ? '…' : date.slice(0, 16).replace(/^(\d{4}):(\d\d):/, '$1-$2-');

export function kindText({ id, type, group }: BrowsePhoto): string {
  if (type === 'raw') return group.companions.length === 0 ? 'RAW' : 'RAW + JPEG';
  return id.slice(id.lastIndexOf('.') + 1).toUpperCase();
}

export const sizeText = ({ size }: BrowsePhoto) => (size === null ? '' : SelectionSummary.fileSize(size));

/** What a screen reader says of a tile or a row called [name]: "IMG_1.CR3, RAW, 4 stars, picked". */
export function spokenEntry(entry: GridEntry, name: string, rating: Rating): string {
  if (entry.kind !== 'photo') return entry.kind === 'parent' ? 'Up a folder' : `${name}, folder`;
  return [name, kindText(entry.photo), spokenRating(rating), entry.photo.onlineOnly && 'only in the cloud'].filter(Boolean).join(', ');
}
