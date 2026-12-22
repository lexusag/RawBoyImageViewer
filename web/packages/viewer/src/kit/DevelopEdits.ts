import { CropRect } from './CropMath.ts';
import { Orientation } from './Orientation.ts';

/**
 * The geometry part of RawBoy's edits JSON (`rawboy:Develop`): what a viewer reads and writes so RawBoy opens the photo
 * turned and cropped the same way.
 */
export interface DevelopGeometry {
  /** Clockwise quarter turns on top of the file's own orientation, 0 to 3. */
  readonly rotation: number;
  /** Mirrored left-right before turning (RawBoy's flipVertical is folded in: top-bottom = left-right + half turn). */
  readonly mirrored: boolean;
  readonly crop: CropRect;
  /**
   * RawBoy straightened or corrected the perspective: its frame isn't the plain turned photo, so the viewer leaves
   * cropping it to RawBoy.
   */
  readonly isStraightened: boolean;
}

export const DevelopGeometry = {
  none: { rotation: 0, mirrored: false, crop: CropRect.full, isStraightened: false } as DevelopGeometry,
  /** The turn and mirror as an orientation on top of the file's. */
  orientation: (g: DevelopGeometry): Orientation => Orientation.of(g.mirrored, g.rotation),
};

const FORMAT = 'rawboy-edit';
const VERSION = 1;

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The edited fields in [json], or null when it isn't RawBoy's. */
function valuesOf(json: string): JsonObject | null {
  let edits: unknown;
  try {
    edits = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isObject(edits) || edits.format !== FORMAT) return null;
  return isObject(edits.values) ? edits.values : {};
}

/** The geometry in RawBoy's edits JSON [json], or null when it isn't RawBoy's. */
function geometry(json: string): DevelopGeometry | null {
  const values = valuesOf(json);
  if (!values) return null;
  const number = (key: string, unset: number) => (typeof values[key] === 'number' ? values[key] : unset);
  const flipVertical = values.flipVertical === true;
  const turn = Orientation.of(
    (values.flipHorizontal === true) !== flipVertical, Math.round(number('rotation', 0)) + (flipVertical ? 2 : 0),
  );
  return {
    rotation: turn.quarterTurns,
    mirrored: turn.mirrored,
    crop: {
      left: number('cropLeft', 0), top: number('cropTop', 0), right: number('cropRight', 1), bottom: number('cropBottom', 1),
    },
    isStraightened: ['straighten', 'perspectiveVertical', 'perspectiveHorizontal'].some((key) => number(key, 0) !== 0),
  };
}

/** [v] to 6 decimals, written as such ("0.65", not "0.65000000000000002"): far below a pixel. */
function tidy(v: number): string {
  const s = v.toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/**
 * [json] (null: none yet) with [geometry]'s turn, mirror and crop; null when no edits are left. Only the geometry keys are
 * edited, in the text: every other key (RawBoy's masks, strokes, curves...) keeps its bytes, order and number formatting.
 */
function write(json: string | null, { rotation, mirrored, crop }: DevelopGeometry): string | null {
  const cropped = !CropRect.isFull(crop);
  const wanted: [key: string, raw: string | null][] = [
    ['rotation', rotation === 0 ? null : String(rotation)],
    ['flipHorizontal', mirrored ? 'true' : null],
    ['flipVertical', null],
    ['cropLeft', cropped && crop.left > 0 ? tidy(crop.left) : null],
    ['cropTop', cropped && crop.top > 0 ? tidy(crop.top) : null],
    ['cropRight', cropped && crop.right < 1 ? tidy(crop.right) : null],
    ['cropBottom', cropped && crop.bottom < 1 ? tidy(crop.bottom) : null],
  ];
  if (json === null || !valuesOf(json)) return fresh(wanted);
  let text = json;
  for (const [key, raw] of wanted) {
    const next = setMember(text, 'values', key, raw);
    if (next === null) return fresh(wanted);
    text = next;
  }
  return objectIn(text, 'values')?.members.length === 0 ? null : text;
}

/** Edits holding just [wanted] (null: none left), as RawBoy writes a first one. */
function fresh(wanted: [key: string, raw: string | null][]): string | null {
  const members = wanted.filter(([, raw]) => raw !== null).map(([key, raw]) => `"${key}":${raw}`);
  return members.length > 0 ? `{"format":"${FORMAT}","version":${VERSION},"values":{${members.join(',')}}}` : null;
}

// Edits of one member of an object in the document's top-level object, made in the text so that nothing else in it
// changes by a byte. Just enough JSON scanning for that; text that doesn't scan answers null.

interface Member {
  key: string;
  /** The key's opening quote. */
  start: number;
  valueStart: number;
  valueEnd: number;
}

interface ScannedObject {
  /** Its opening brace. */
  open: number;
  members: Member[];
}

/**
 * [text] with member [key] of the object [container] (a member of the top-level object) set to the JSON [raw] (null
 * removes it). A value that already means [raw] is left as it is.
 */
function setMember(text: string, container: string, key: string, raw: string | null): string | null {
  const object = objectIn(text, container);
  if (!object) return null;
  const { open, members } = object;
  const replaced = (start: number, end: number, by: string) => text.slice(0, start) + by + text.slice(end);
  const i = members.findIndex((m) => m.key === key);
  const member = members[i];
  if (member && raw !== null) {
    const old = text.slice(member.valueStart, member.valueEnd);
    return old === raw || Number(old) === Number(raw) ? text : replaced(member.valueStart, member.valueEnd, raw);
  }
  if (member) {
    // Its comma goes too: the one after it, or before it when it is the last.
    if (i + 1 < members.length) return replaced(member.start, members[i + 1].start, '');
    return replaced(i > 0 ? members[i - 1].valueEnd : member.start, member.valueEnd, '');
  }
  if (raw === null) return text;
  const last = members.at(-1);
  const at = last ? last.valueEnd : open + 1;
  return replaced(at, at, `${last ? ',' : ''}"${key}":${raw}`);
}

/** The object that is member [name] of [text]'s top-level object. */
function objectIn(text: string, name: string): ScannedObject | null {
  const member = scanObject(text, skipSpace(text, 0))?.members.find((m) => m.key === name);
  return member ? scanObject(text, member.valueStart) : null;
}

function skipSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && ' \n\r\t'.includes(text[i])) i++;
  return i;
}

/** The end (exclusive) of the string starting at the quote [from]. */
function stringEnd(text: string, from: number): number | null {
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i + 1;
  }
  return null;
}

/** The end (exclusive) of the value starting at [from]. */
function valueEnd(text: string, from: number): number | null {
  if (text[from] === '"') return stringEnd(text, from);
  let i = from;
  if (text[from] !== '{' && text[from] !== '[') {
    while (i < text.length && !',}] \n\r\t'.includes(text[i])) i++;
    return i > from ? i : null;
  }
  let depth = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const end = stringEnd(text, i);
      if (end === null) return null;
      i = end;
      continue;
    }
    if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i + 1;
    i++;
  }
  return null;
}

/** The members of the object whose `{` is at [open]. */
function scanObject(text: string, open: number): ScannedObject | null {
  if (text[open] !== '{') return null;
  const members: Member[] = [];
  let i = skipSpace(text, open + 1);
  if (text[i] === '}') return { open, members };
  while (text[i] === '"') {
    const keyEnd = stringEnd(text, i);
    if (keyEnd === null) return null;
    const colon = skipSpace(text, keyEnd);
    if (text[colon] !== ':') return null;
    const valueStart = skipSpace(text, colon + 1);
    const end = valueEnd(text, valueStart);
    if (end === null) return null;
    members.push({ key: text.slice(i + 1, keyEnd - 1), start: i, valueStart, valueEnd: end });
    i = skipSpace(text, end);
    if (text[i] === '}') return { open, members };
    if (text[i] !== ',') return null;
    i = skipSpace(text, i + 1);
  }
  return null;
}

/** RawBoy's edits JSON (`XmpSidecar.readDevelop`): its geometry, read and written. */
export const DevelopEdits = { format: FORMAT, version: VERSION, geometry, write };
