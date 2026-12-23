import { ifdNumbers, ifdValue, SelectionSummary, type ByteSource, type Ifd, type IfdValue } from '../kit/index.ts';
import { DNG_TAGS, EXIF_TAGS, GPS_TAGS, PLACES, TIFF_TAGS } from './exifTags.ts';
import { readHeaders, textOf } from './PhotoHeaders.ts';

/** One line of the full metadata list: a readable name and the value as text. */
export interface MetadataEntry {
  readonly name: string;
  readonly value: string;
}

/** A block of metadata that belongs together (EXIF, GPS, XMP...). */
export interface MetadataGroup {
  readonly name: string;
  readonly entries: readonly MetadataEntry[];
}

/** The most values of a list shown on one line. */
const LIST_LIMIT = 48;
/** Longer than any list worth reading; the rest is only counted. */
const MOST_BYTES = 64 << 10;

const TAG_USER_COMMENT = 0x9286;
/** Texts whose sixteen-bit characters are written as bytes. */
const WIDE_TEXTS = new Set([0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f]);

const byName = new Intl.Collator(undefined, { numeric: true });
const sorted = (entries: readonly MetadataEntry[]) => entries.toSorted((a, b) => byName.compare(a.name, b.name));

/**
 * Everything a file's headers say: the TIFF, EXIF, GPS and DNG tags, unknown ones by their numbers, and every XMP property
 * (so custom ones, such as RawBoy Camera's ImageDescription note or `rawboy:` fields, show up). Makers' notes are only named:
 * each maker has a format of its own.
 */
export const FullMetadata = {
  /** The groups of [source], in reading order, or none when nothing in it can be read. */
  async read(source: ByteSource, isRaw: boolean): Promise<MetadataGroup[]> {
    const headers = await readHeaders(source, isRaw);
    const image: MetadataEntry[] = [];
    if (headers.depth) image.push({ name: 'Depth', value: String(headers.depth) });
    if (headers.profile) image.push({ name: 'Profile Name', value: headers.profile });
    const isDng = (tag: number) => tag in DNG_TAGS;
    const groups = [
      { name: 'Image', entries: image },
      { name: 'TIFF', entries: await entriesOf(source, headers.ifd0, { ...EXIF_TAGS, ...TIFF_TAGS }, (tag) => !isDng(tag)) },
      { name: 'EXIF', entries: await entriesOf(source, headers.exif, EXIF_TAGS) },
      { name: 'GPS', entries: await entriesOf(source, await headers.gps(), GPS_TAGS) },
      { name: 'DNG', entries: await entriesOf(source, headers.ifd0, DNG_TAGS, isDng) },
      { name: 'XMP', entries: headers.xmp ? xmpEntries(headers.xmp) : [] },
    ];
    return groups.filter((g) => g.entries.length > 0).map(({ name, entries }) => ({ name, entries: sorted(entries) }));
  },

  /**
   * "ExposureTime" → "Exposure Time", "ISOSpeedRatings" → "ISO Speed Ratings", "FNumber" → "F Number", "1234" → "Tag 1234".
   * Names with a space or colon (XMP paths) are left as they are.
   */
  humanise(key: string): string {
    if (/^\d+$/.test(key)) return `Tag ${key}`;
    if (/[ :/]/.test(key)) return key;
    // A word starts after a lower-case letter or digit, or where an acronym ends ("ISOSpeed" → "ISO Speed").
    return key.replace(/(?<=[\p{Ll}\d])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, ' ');
  },

  /**
   * Entries whose name or value contains [query] (ignoring case and accents), dropping groups left empty. An empty query
   * keeps everything; a group whose own name matches stays whole.
   */
  filter(groups: readonly MetadataGroup[], query: string): readonly MetadataGroup[] {
    const wanted = plain(query.trim());
    if (!wanted) return groups;
    const matches = (text: string) => plain(text).includes(wanted);
    return groups
      .map((g) => (matches(g.name) ? g : { ...g, entries: g.entries.filter((e) => matches(e.name) || matches(e.value)) }))
      .filter((g) => g.entries.length > 0);
  },

  /** The list as plain text ("Group", then "Name: value" lines), for the clipboard. */
  text(groups: readonly MetadataGroup[]): string {
    return groups.map((g) => [g.name, ...g.entries.map((e) => `${e.name}: ${e.value}`)].join('\n')).join('\n\n');
  },
};

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function entriesOf(
  source: ByteSource, ifd: Ifd | null, names: Readonly<Record<number, string>>, wanted = (_tag: number) => true,
): Promise<MetadataEntry[]> {
  const entries: MetadataEntry[] = [];
  if (!ifd) return entries;
  for (const tag of ifd.tags.keys()) {
    if (PLACES.has(tag) || !wanted(tag)) continue;
    const found = await ifdValue(source, ifd, tag, MOST_BYTES);
    const value = found && format(tag, found, ifd.le);
    if (value) entries.push({ name: FullMetadata.humanise(names[tag] ?? String(tag)), value });
  }
  return entries;
}

/** A tag's value as text: numbers without trailing zeros, lists joined, binary as its size. Null for an empty one. */
function format(tag: number, value: IfdValue, le: boolean): string | null {
  const { type, count, bytes } = value;
  if (type === 2) return textOf(bytes);
  if (WIDE_TEXTS.has(tag)) return new TextDecoder('utf-16le').decode(bytes).replace(/\0/g, '').trim() || null;
  // Eight bytes naming the character set, then the text.
  if (tag === TAG_USER_COMMENT) return textOf(bytes.subarray(8));
  if ((type === 1 || type === 7) && count > LIST_LIMIT) return `${SelectionSummary.fileSize(count)} of binary data`;
  // EXIF writes its version numbers and a few words as undefined bytes.
  if (type === 7 && bytes.length > 1 && bytes.every((b) => b >= 0x20 && b < 0x7f)) return textOf(bytes);
  const shown = ifdNumbers(value, le).slice(0, LIST_LIMIT).map(numberText).join(', ');
  return count > LIST_LIMIT ? `${shown}, … (${count} values)` : shown || null;
}

const numberText = (n: number) => (Number.isFinite(n) ? String(Number.isInteger(n) ? n : Number(n.toPrecision(7))) : '–');

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

/** Every property of an XMP packet by its path ("dc:creator", "xmpMM:History/stEvt:action"), lists on one line. */
function xmpEntries(packet: string): MetadataEntry[] {
  if (typeof DOMParser === 'undefined') return [];
  const xml = new DOMParser().parseFromString(packet.slice(Math.max(packet.indexOf('<x:xmpmeta'), 0)).replace(/<\?xpacket end[^]*$/, ''), 'text/xml');
  const values = new Map<string, string[]>();
  const add = (path: string, text: string | null) => {
    if (text?.trim()) values.set(path, [...(values.get(path) ?? []), text.trim()]);
  };
  const properties = (element: Element, path: string) => {
    for (const { namespaceURI, prefix, name, value } of element.attributes) {
      if (prefix && prefix !== 'xmlns' && prefix !== 'xml' && namespaceURI !== RDF) add(path + name, value);
    }
    for (const child of element.children) {
      if (child.namespaceURI === RDF) properties(child, path);
      else visit(child, path + child.nodeName);
    }
  };
  const visit = (element: Element, path: string) => {
    if (element.children.length === 0) add(path, element.textContent);
    const isList = [...element.children].some((c) => c.namespaceURI === RDF && ['Seq', 'Bag', 'Alt'].includes(c.localName));
    if (!isList) return properties(element, `${path}/`);
    for (const item of element.querySelectorAll(':scope > * > *')) {
      if (item.children.length === 0) add(path, item.textContent);
      properties(item, `${path}/`);
    }
  };
  for (const description of xml.getElementsByTagNameNS(RDF, 'Description')) {
    if (description.parentElement?.localName === 'RDF') properties(description, '');
  }
  return [...values].map(([name, all]) => ({
    name,
    value: all.length > LIST_LIMIT ? `${all.slice(0, LIST_LIMIT).join(', ')}, … (${all.length} values)` : all.join(', '),
  }));
}
