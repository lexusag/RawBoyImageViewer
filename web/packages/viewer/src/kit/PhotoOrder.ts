/** How the browser orders photos: by when they were shot, or by file name. Remembered. */
export type PhotoSort = 'date' | 'name';

export const PhotoSort = { allCases: ['date', 'name'] as readonly PhotoSort[] };

/** What a photo is ordered by: its date as EXIF writes it (null when it has none) and its file name. */
export interface Dated {
  date: string | null;
  name: string;
}

/** What is selected, and where a range selection starts from. */
export interface Selection {
  selection: ReadonlySet<string>;
  anchor: string | null;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** [text] as an EXIF date "YYYY:MM:DD HH:MM:SS" (sorts as text) if it is one, else null (blank or zero clocks). */
function validDate(text: string | null | undefined): string | null {
  const date = text?.replace(/^[\s\0]+/, '').slice(0, 19);
  return date && /^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(date) && !date.startsWith('0000') ? date : null;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * A file's modified time (milliseconds since 1970) as an EXIF date, in local time unless [timeZone] names another zone:
 * the date of photos with no capture date.
 */
function fileDate(modified: number | null, timeZone?: string): string | null {
  if (modified === null || !(modified > 0)) return null;
  const d = new Date(modified);
  if (Number.isNaN(d.getTime())) return null;
  if (timeZone === undefined) {
    return `${pad(d.getFullYear(), 4)}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} `
      + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}:${part('month')}:${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`;
}

/** Runs of digits, and everything else one character at a time. */
const PIECES = /[0-9]+|[^0-9]/gu;
const isNumber = (piece: string) => piece[0] >= '0' && piece[0] <= '9';

/** -1, 0 or 1: numbers by value (of any length), other characters by their code. */
function comparePieces(a: string, b: string): number {
  if (isNumber(a) && isNumber(b)) {
    const x = a.replace(/^0+/, '');
    const y = b.replace(/^0+/, '');
    return x.length !== y.length ? Math.sign(x.length - y.length) : byText(x, y);
  }
  return Math.sign(a.codePointAt(0)! - b.codePointAt(0)!);
}

/**
 * File names as people read them: case-insensitive, runs of digits by value ("IMG_9" before "IMG_10"). Not a collator:
 * the Mac Viewer compares character codes here, and a collator puts "IMG_1" before "IMG1".
 */
function compareNames(a: string, b: string): number {
  const x = a.toLowerCase().normalize('NFC').match(PIECES) ?? [];
  const y = b.toLowerCase().normalize('NFC').match(PIECES) ?? [];
  for (let i = 0; i < x.length && i < y.length; i++) {
    const order = comparePieces(x[i], y[i]);
    if (order !== 0) return order;
  }
  return Math.sign(x.length - y.length) || byText(a, b);
}

function compareDates(a: string | null, b: string | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return byText(a, b);
}

/**
 * [a] against [b] for [sort], as `Array.sort` wants it: `date` by date (oldest first; those without one after the rest,
 * by name), then name; `name` by name, then date.
 */
function compare(sort: PhotoSort, a: Dated, b: Dated): number {
  return sort === 'date'
    ? compareDates(a.date, b.date) || compareNames(a.name, b.name)
    : compareNames(a.name, b.name) || compareDates(a.date, b.date);
}

/** The first of [items] from [index] onwards that [kept] has, else the last one before it. */
function nearest(items: readonly string[], index: number, kept: ReadonlySet<string>): string | null {
  return items.slice(index).find((id) => kept.has(id)) ?? items.slice(0, index).findLast((id) => kept.has(id)) ?? null;
}

/**
 * The photo to show when [previous] (at [index], [current]) becomes [remaining]: [current] when it is still there, else
 * the first photo from [index] onwards in [previous] that remains, else the last one before [index].
 */
function nextAfterRemoval(change: {
  previous: readonly string[]; remaining: readonly string[]; current: string | null; index: number;
}): string | null {
  const { previous, remaining, current, index } = change;
  if (remaining.length === 0) return null;
  const kept = new Set(remaining);
  if (current !== null && kept.has(current)) return current;
  const next = index >= 0 && index < previous.length ? nearest(previous, index, kept) : null;
  return next ?? remaining[Math.min(Math.max(index, 0), remaining.length - 1)];
}

/**
 * The browser's selection and anchor after the folder or filter changes: what remains of [selection], or, when all of it
 * was removed, the next photo (or item) after where the selection stood. Items are the photos and folders shown; without
 * them there are only photos.
 */
function selectionAfterRemoval(change: Selection & {
  previousPhotos: readonly string[]; remainingPhotos: readonly string[];
  previousItems?: readonly string[]; remainingItems?: readonly string[];
}): Selection {
  const { previousPhotos, remainingPhotos, selection, anchor } = change;
  const previousItems = change.previousItems ?? previousPhotos;
  const remainingItems = change.remainingItems ?? remainingPhotos;
  const keptItems = new Set(remainingItems);
  const keptPhotos = new Set(remainingPhotos);
  const only = (id: string): Selection => ({ selection: new Set([id]), anchor: id });
  const nothing = (at: string | undefined): Selection => ({ selection: new Set(), anchor: at ?? null });

  if (selection.size > 0) {
    const surviving = new Set([...selection].filter((id) => keptItems.has(id)));
    if (surviving.size > 0) {
      const kept = anchor !== null && surviving.has(anchor) ? anchor : remainingItems.find((id) => surviving.has(id));
      return { selection: surviving, anchor: kept ?? null };
    }
    /** Where the selection stood: at the anchor, else at its first member. */
    const start = (ids: readonly string[]) => {
      const at = anchor === null ? -1 : ids.indexOf(anchor);
      return at >= 0 ? at : ids.findIndex((id) => selection.has(id));
    };
    const photo = start(previousPhotos);
    if (photo >= 0) {
      const next = nearest(previousPhotos, photo, keptPhotos) ?? remainingPhotos[0];
      return next === undefined ? nothing(remainingItems[0]) : only(next);
    }
    const item = start(previousItems);
    const next = item >= 0 ? nearest(previousItems, item, keptItems) : null;
    return next === null ? nothing(remainingPhotos[0] ?? remainingItems[0]) : only(next);
  }

  if (anchor !== null) {
    if (keptItems.has(anchor)) return nothing(anchor);
    const photo = previousPhotos.indexOf(anchor);
    const next = photo >= 0 ? nearest(previousPhotos, photo, keptPhotos) : null;
    if (next !== null) return nothing(next);
  }
  return nothing(remainingPhotos[0] ?? remainingItems[0]);
}

/** Photo order for `PhotoSort`: the Mac Viewer's, keep the two in step (`Fixtures/names.json` checks both). */
export const PhotoOrder = {
  validDate,
  fileDate,
  compareNames,
  compare,
  /** Whether [a] goes before [b] for [sort]. */
  inOrder: (sort: PhotoSort, a: Dated, b: Dated) => compare(sort, a, b) < 0,
  nextAfterRemoval,
  selectionAfterRemoval,
};
