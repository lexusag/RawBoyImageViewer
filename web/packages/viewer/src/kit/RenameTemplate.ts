import { fold, PhotoGroups, type PhotoGroup } from './PhotoGroups.ts';

/** What a rename template can use about one photo. */
export interface RenameContext {
  /** The photo's main file name, with or without extension. */
  readonly fileName: string;
  readonly camera?: string | null;
  readonly lens?: string | null;
  readonly iso?: number | null;
  /** "YYYY:MM:DD HH:MM:SS" (EXIF), or null if unknown. */
  readonly date?: string | null;
  /** The name of the folder the photo is in. */
  readonly folder?: string | null;
  /** The photo's number in this rename, for `#` (1 when left out). */
  readonly index?: number;
  /** What `{name}` gives, when it isn't the file's own stem (a find and replace applied to the original name). */
  readonly originalStem?: string | null;
}

/** What the dialog starts with: the original name, so nothing changes until the user edits it. */
const defaultTemplate = '{name}';

/** The keywords, for the dialog's buttons and the help. */
const keywords: readonly { readonly token: string; readonly text: string }[] = [
  { token: '{name}', text: 'original name' },
  { token: '{date}', text: '2026-11-11' },
  { token: '{time}', text: '14-30-05' },
  { token: '{camera}', text: 'camera' },
  { token: '{lens}', text: 'lens' },
  { token: '{iso}', text: 'ISO' },
  { token: '{folder}', text: 'folder name' },
  { token: '{year}', text: 'year' },
  { token: '{month}', text: 'month' },
  { token: '{day}', text: 'day' },
  { token: '{hour}', text: 'hour' },
  { token: '{minute}', text: 'minute' },
  { token: '{second}', text: 'second' },
  { token: '###', text: 'number: ### = 001' },
];

const maxStem = 150;
const refused = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const trimmed = (text: string) => text.replace(/^[ .]+|[ .]+$/g, '');

/**
 * [text] with characters file systems refuse replaced, the ends trimmed (Windows drops trailing dots and spaces) and
 * the length capped.
 */
function sanitize(text: string): string {
  let name = trimmed(text.replace(refused, '_').replace(/\p{White_Space}+/gu, ' '));
  if (name.length > maxStem) {
    const whole = [...characters.segment(name)].slice(0, maxStem);
    name = trimmed(whole.map((c) => c.segment).join(''));
  }
  return reserved.test(name) ? `_${name}` : name;
}

/** What the date keywords give for an EXIF date; empty when it isn't one. */
function dateValues(date: string | null | undefined): [keyword: string, value: string][] {
  const parts = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(date ?? '')?.slice(1) ?? [];
  const [year = '', month = '', day = '', hour = '', minute = '', second = ''] = parts;
  const known = parts.length > 0;
  return Object.entries({
    year, month, day, hour, minute, second,
    yy: year.slice(2),
    date: known ? `${year}-${month}-${day}` : '',
    time: known ? `${hour}-${minute}-${second}` : '',
  });
}

/**
 * File name templates for renaming photos: RawBoy Auto's export template without its look keyword, plus `{folder}`. Text
 * with `{keywords}` and `#` counters, e.g. `{date}_###` → "2026-11-11_001". Keywords are case-insensitive:
 *
 *     {name} original name without extension   {camera} camera make and model   {lens} lens name
 *     {iso}  ISO speed                         {folder} the folder's name
 *     {date} 2026-11-11   {time} 14-30-05   {year} {yy} {month} {day} {hour} {minute} {second}  (shoot date)
 *     #, ##, ###…  the photo's number: # = 1, ## = 01, ### = 001 (a run of #s sets the width)
 *
 * Anything else is kept as typed, and a keyword with no value for a photo (no lens name…) is left out. Characters file
 * systems refuse (`/ \ : * ? " < > |` and control characters) become "_". The extension is kept by the caller.
 */
export const RenameTemplate = {
  defaultTemplate,
  keywords,
  sanitize,

  /**
   * The name (without extension) [template] gives [context], or [template] itself when [literal] (a typed name: `#` and
   * braces mean themselves). Empty when it gives nothing.
   */
  apply(template: string, context: RenameContext, literal = false): string {
    if (literal) return sanitize(template);
    const values = new Map([
      ['name', context.originalStem ?? PhotoGroups.stem(context.fileName)],
      ['camera', context.camera ?? ''],
      ['lens', context.lens ?? ''],
      ['iso', context.iso && context.iso > 0 ? String(context.iso) : ''],
      ['folder', context.folder ?? ''],
      ...dateValues(context.date),
    ]);
    const number = String(Math.max(0, context.index ?? 1));
    const text = template.trim() === '' ? defaultTemplate : template;
    return sanitize(text.replace(/\{([a-z]+)\}|#+/gi, (typed: string, keyword?: string) =>
      // Unknown words stay as typed, so a typo shows in the preview.
      keyword === undefined ? number.padStart(typed.length, '0') : values.get(keyword.toLowerCase()) ?? typed));
  },
};

/**
 * Find and replace on a name: plain text or a regular expression, applied to the original name (before the template) or
 * to the name the template gives.
 */
export interface RenameReplace {
  readonly find: string;
  readonly replace: string;
  readonly regex: boolean;
  readonly caseSensitive: boolean;
  /** `original`: the photo's own name (`{name}` then gives the replaced one). `result`: what the template gives. */
  readonly target: 'original' | 'result';
}

const none: RenameReplace = { find: '', replace: '', regex: false, caseSensitive: false, target: 'result' };

/** [replace]'s expression, or null when it isn't a valid one. */
function expression({ find, regex, caseSensitive }: RenameReplace): RegExp | null {
  // Unicode expressions refuse a needless backslash (`\-`, `\_`), which the Mac app takes as the character itself.
  const pattern = regex
    ? find.replace(/\\([^a-z0-9])/giu, (_, char: string) => `\\u{${char.codePointAt(0)!.toString(16)}}`)
    : find.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  try {
    return new RegExp(pattern, caseSensitive ? 'gu' : 'giu');
  } catch {
    return null;
  }
}

/**
 * What [template] gives for a match with [groups] (the whole match first), as the Mac app's regular expressions write
 * it: `$1`… and `$0` the groups, `\$` a dollar sign. `$12` is group 12 only when there are that many groups.
 */
function expanded(template: string, groups: readonly (string | undefined)[]): string {
  const digits = String(Math.max(1, groups.length - 1)).length;
  return template.replace(new RegExp(`\\\\(.?)|\\$(\\d{1,${digits}})`, 'gsu'), (_, char?: string, group?: string) =>
    char ?? groups[Number(group)] ?? '');
}

export const RenameReplace = {
  none,

  /** Whether anything is to be replaced. */
  isActive: (replace: RenameReplace): boolean => replace.find !== '',

  /** Why the regular expression can't be used, or null when it can (or when it isn't one). */
  error: (replace: RenameReplace): string | null =>
    replace.regex && expression(replace) === null ? 'Not a valid regular expression' : null,

  /** [text] with every match replaced. An invalid regular expression changes nothing. */
  apply(replace: RenameReplace, text: string): string {
    const find = RenameReplace.isActive(replace) ? expression(replace) : null;
    if (!find) return text;
    if (!replace.regex) return text.replace(find, () => replace.replace);
    return text.replace(find, (...match: unknown[]) => {
      // The match and its groups come first, then the match's place.
      const groups = match.slice(0, match.findIndex((part) => typeof part === 'number'));
      return expanded(replace.replace, groups as (string | undefined)[]);
    });
  },
};

export type RenameStatus =
  | { readonly kind: 'ok' }
  /** The template gives the name it has. */
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'conflict'; readonly reason: string };

/** One photo in a rename: the files it has now and what each becomes. */
export interface RenameItem {
  /** The photo's id in the browser (its main file's old name). */
  readonly id: string;
  readonly oldStem: string;
  readonly newStem: string;
  /** Every file of the photo: main, JPEG companions, sidecars. */
  readonly files: readonly { readonly old: string; readonly new: string }[];
  readonly status: RenameStatus;
}

export const RenameItem = {
  /** The main file's new name. */
  newMain: (item: RenameItem): string => item.files[0]?.new ?? item.id,
};

const conflict = (reason: string): RenameStatus => ({ kind: 'conflict', reason });

/**
 * [name] with the photo's [oldStem] (whatever its case and however its accents are written) replaced by [newStem], so
 * "IMG_1.CR2.xmp" → "B.CR2.xmp"; null when [name] doesn't start with it.
 */
function renamed(name: string, oldStem: string, newStem: string): string | null {
  if (name.startsWith(oldStem)) return newStem + name.slice(oldStem.length);
  const old = fold(oldStem);
  for (let end = name.length; end > 0; end--) {
    if (fold(name.slice(0, end)) === old) return newStem + name.slice(end);
  }
  return null;
}

/** What a rename would do, worked out before anything is touched. */
export const RenamePlan = {
  renamed,

  /**
   * Plans renaming [photos] (each with its context and sidecars as they are now) by [template], numbering from [start]
   * in the order given. [existing] is every file name in the folder. A new name that is taken by a file outside the
   * rename, or given to two photos, is a conflict: nothing is renamed over anything.
   */
  make(rename: {
    photos: readonly { readonly group: PhotoGroup; readonly context: RenameContext }[];
    template: string;
    start: number;
    existing: readonly string[];
    literal?: boolean;
    replace?: RenameReplace;
  }): RenameItem[] {
    const { photos, template, start, existing, literal = false, replace = none } = rename;
    // A typed name has no `{name}`, so the replace goes on what was typed.
    const beforeTemplate = replace.target === 'original' && !literal;

    const items = photos.map(({ group, context }, n): RenameItem => {
      const numbered: RenameContext = { ...context, index: start + n };
      const newStem = beforeTemplate
        ? RenameTemplate.apply(template, {
            ...numbered,
            originalStem: RenameReplace.apply(replace, PhotoGroups.stem(context.fileName)),
          })
        : sanitize(RenameReplace.apply(replace, RenameTemplate.apply(template, numbered, literal)));
      const files = [group.main, ...group.companions, ...group.sidecars].map((name) => (
        { old: name, new: renamed(name, group.stem, newStem) ?? name }));
      const unchanged = files.every((file) => file.old === file.new);
      const status: RenameStatus = newStem === '' ? conflict('Empty name') : { kind: unchanged ? 'unchanged' : 'ok' };
      return { id: group.main, oldStem: group.stem, newStem, files, status };
    });

    // Names the rename frees: what the photos that change have now. The rest of the folder stays in the way.
    const blocked = new Set(existing.map(fold));
    for (const item of items) {
      if (item.status.kind === 'ok') for (const file of item.files) blocked.delete(fold(file.old));
    }
    const users = new Map<string, number>();
    for (const { files } of items) {
      for (const file of files) users.set(fold(file.new), (users.get(fold(file.new)) ?? 0) + 1);
    }
    const taken = (name: string): RenameStatus | null => {
      if ((users.get(fold(name)) ?? 0) > 1) return conflict('Same name as another photo');
      return blocked.has(fold(name)) ? conflict(`${name} already exists`) : null;
    };
    return items.map((item) => {
      if (item.status.kind !== 'ok') return item;
      for (const file of item.files) {
        const status = taken(file.new);
        if (status) return { ...item, status };
      }
      return item;
    });
  },

  /** Whether the rename can go ahead: something changes and nothing conflicts. */
  canApply: (items: readonly RenameItem[]): boolean =>
    items.every((i) => i.status.kind !== 'conflict') && items.some((i) => i.status.kind === 'ok'),
};
