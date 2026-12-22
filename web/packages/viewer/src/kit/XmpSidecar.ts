import type { Rating } from './Rating.ts';
import { extensionOf } from './PhotoFileType.ts';

const XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const RAWBOY_NS = 'http://ns.rawboy.app/1.0/';
const TIFF_NS = 'http://ns.adobe.com/tiff/1.0/';

/** The text has no rdf:Description to add a field to. */
export class NotASidecarError extends Error {
  override readonly name = 'NotASidecarError';
  constructor() {
    super('Not an XMP sidecar (no rdf:Description)');
  }
}

const EMPTY = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="RawBoy">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;

type Field = 'xmp:Rating' | 'rawboy:Pick' | 'rawboy:Develop' | 'rawboy:Auto' | 'tiff:Orientation';

/** Where a field stands in a sidecar's text: its value, and all of it with the space in front. */
interface Found {
  valueStart: number;
  valueEnd: number;
  start: number;
  end: number;
}

/** The first attribute (name="v"), else the first simple element (<name>v</name>), called [name]. */
function find(text: string, name: Field): Found | null {
  const attribute = new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"<]*)"|'([^'<]*)')`).exec(text);
  if (attribute) {
    const start = attribute.index;
    const valueStart = start + attribute[1].length + 1;
    return { start, valueStart, valueEnd: valueStart + (attribute[2] ?? attribute[3]).length, end: start + attribute[0].length };
  }
  const element = new RegExp(`(\\s*<${name}>)([^<]*)</${name}>`).exec(text);
  if (!element) return null;
  const start = element.index;
  const valueStart = start + element[1].length;
  return { start, valueStart, valueEnd: valueStart + element[2].length, end: start + element[0].length };
}

function fieldValue(text: string, name: Field): string | null {
  const found = find(text, name);
  return found && text.slice(found.valueStart, found.valueEnd).trim();
}

/**
 * Sets [name] to [value] where it already is (attribute or element), else adds it as an attribute of the first
 * rdf:Description, declaring its prefix there if that element doesn't. A null value removes the field.
 */
function setField(text: string, name: Field, namespace: string, value: string | null): string {
  const found = find(text, name);
  if (found) {
    return value === null
      ? text.slice(0, found.start) + text.slice(found.end)
      : text.slice(0, found.valueStart) + value + text.slice(found.valueEnd);
  }
  if (value === null) return text;
  const description = /<rdf:Description\b[^>]*?(?=\/?>)/.exec(text);
  if (!description) throw new NotASidecarError();
  const prefix = name.slice(0, name.indexOf(':'));
  const declared = new RegExp(`\\sxmlns:${prefix}\\s*=`).test(description[0]);
  const at = description.index + description[0].length;
  return `${text.slice(0, at)}${declared ? '' : `\n   xmlns:${prefix}="${namespace}"`}\n   ${name}="${value}"${text.slice(at)}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Entities that aren't XML's, or name no character, stay as they are. */
const unescapeXml = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/gi, (whole, hex, decimal, name) => {
  if (name) return ENTITIES[name.toLowerCase()];
  const code = hex ? parseInt(hex, 16) : Number(decimal);
  return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? whole : String.fromCodePoint(code);
});

/** The JSON in [name], or null when there is none. */
const readJson = (text: string, name: Field) => {
  const value = fieldValue(text, name);
  return value ? unescapeXml(value) : null;
};

/** The rating in a sidecar's text. */
function read(text: string): Rating {
  const rating = Number(fieldValue(text, 'xmp:Rating') ?? 0) || 0;
  if (rating < 0) return { stars: 0, flag: 'reject' };
  return { stars: Math.min(5, Math.round(rating)), flag: fieldValue(text, 'rawboy:Pick') === '1' ? 'pick' : null };
}

/** [text] (null: a new sidecar) with [rating] written into it. */
function write(text: string | null, rating: Rating): string {
  const rated = setField(text ?? EMPTY, 'xmp:Rating', XMP_NS, String(rating.flag === 'reject' ? -1 : rating.stars));
  return setField(rated, 'rawboy:Pick', RAWBOY_NS, rating.flag === 'pick' ? '1' : null);
}

/**
 * Ratings, orientation and RawBoy's edits in XMP sidecars, as Lightroom, Capture One and darktable read them: xmp:Rating
 * 0-5 stars, -1 = rejected. Picks have no standard XMP field, so RawBoy keeps them in its own namespace
 * (rawboy:Pick="1"), with its edits (rawboy:Develop) and Auto settings (rawboy:Auto).
 *
 * Existing sidecars usually hold another app's edits: only RawBoy's fields are changed, in place, and everything else is
 * kept byte for byte. Writing into text that is no sidecar throws `NotASidecarError`.
 */
export const XmpSidecar = {
  read,
  write,

  /** Whether [text] holds a rating or a pick (RawBoy reads the first sidecar that does). */
  hasRating: (text: string): boolean => text.includes('xmp:Rating') || text.includes('rawboy:Pick'),

  /** The orientation a sidecar sets for its photo (`tiff:Orientation`, where Lightroom keeps a rotation of a raw), or null. */
  readOrientation(text: string): number | null {
    const value = fieldValue(text, 'tiff:Orientation');
    return value !== null && /^[1-8]$/.test(value) ? Number(value) : null;
  },

  /** [text] (null: a new sidecar) with `tiff:Orientation` set to [orientation]; null removes it. */
  writeOrientation: (text: string | null, orientation: number | null): string =>
    setField(text ?? EMPTY, 'tiff:Orientation', TIFF_NS, orientation === null ? null : String(orientation)),

  /** RawBoy's edits (`rawboy:Develop`, JSON) in a sidecar's text, or null. */
  readDevelop: (text: string): string | null => readJson(text, 'rawboy:Develop'),

  /** [text] (null: a new sidecar) with RawBoy's edits set to [json]; null removes them. */
  writeDevelop: (text: string | null, json: string | null): string =>
    setField(text ?? EMPTY, 'rawboy:Develop', RAWBOY_NS, json === null ? null : escapeXml(json)),

  /** A photo's RawBoy Auto settings (`rawboy:Auto`, JSON) in a sidecar's text, or null. */
  readAuto: (text: string): string | null => readJson(text, 'rawboy:Auto'),

  /** [text] (null: a new sidecar) with RawBoy's Auto settings set to [json]; null removes them. */
  writeAuto: (text: string | null, json: string | null): string =>
    setField(text ?? EMPTY, 'rawboy:Auto', RAWBOY_NS, json === null ? null : escapeXml(json)),
};

export const PhotoSidecar = {
  /**
   * The name of [photo]'s sidecar among its folder's [names]: an existing NAME.xmp, else darktable's NAME.EXT.xmp (both
   * matched ignoring case), else the NAME.xmp to create.
   */
  nameFor(photo: string, names: readonly string[]): string {
    const extension = extensionOf(photo);
    const own = `${extension ? photo.slice(0, -extension.length - 1) : photo}.xmp`;
    const named = (name: string) => names.find((n) => n.toLowerCase() === name.toLowerCase());
    return named(own) ?? named(`${photo}.xmp`) ?? own;
  },
};
