import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DevelopEdits, DevelopGeometry, NotASidecarError, PhotoSidecar, XmpSidecar, type Rating } from '../../src/kit/index.ts';

const r = (stars: number, flag: Rating['flag'] = null): Rating => ({ stars, flag });

const lightroom = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   xmp:Rating="2"
   crs:Exposure2012="+0.35">
   <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 0</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;

describe('ratings', () => {
  test('a new sidecar reads back', () => {
    for (const rating of [r(3), r(0, 'reject'), r(5, 'pick')]) {
      const text = XmpSidecar.write(null, rating);
      expect(XmpSidecar.read(text)).toEqual(rating);
      expect(text).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
      expect(text.startsWith('<?xpacket begin="\uFEFF"')).toBe(true);
    }
  });

  test('rejects are rating -1', () => {
    expect(XmpSidecar.write(null, r(4, 'reject'))).toContain('xmp:Rating="-1"');
    expect(XmpSidecar.read('<rdf:Description xmp:Rating="-1"/>')).toEqual(r(0, 'reject'));
  });

  test("changes only the rating in another app's sidecar", () => {
    expect(XmpSidecar.read(lightroom)).toEqual(r(2));
    const out = XmpSidecar.write(lightroom, r(4, 'pick'));
    const back = out.replace('xmp:Rating="4"', 'xmp:Rating="2"').replace(/\n\s+xmlns:rawboy="[^"]+"\n\s+rawboy:Pick="1"/, '');
    expect(back).toBe(lightroom);
    expect(XmpSidecar.read(out)).toEqual(r(4, 'pick'));
    const unpicked = XmpSidecar.write(out, r(4));
    expect(XmpSidecar.read(unpicked)).toEqual(r(4));
    expect(unpicked).not.toContain('rawboy:Pick');
  });

  test('updates element ratings, and declares xmp where it is missing', () => {
    const darktable = '<rdf:Description rdf:about="" xmlns:darktable="http://darktable.sf.net/"><xmp:Rating>1</xmp:Rating></rdf:Description>';
    expect(XmpSidecar.read(XmpSidecar.write(darktable, r(5)))).toEqual(r(5));
    expect(XmpSidecar.write(darktable, r(5))).toContain('<xmp:Rating>5</xmp:Rating>');
    const bare = '<rdf:Description rdf:about="" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Make="X"/>';
    const out = XmpSidecar.write(bare, r(1));
    expect(out).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    expect(out.endsWith('xmp:Rating="1"/>')).toBe(true);
  });

  test('odd ratings', () => {
    const read = (value: string) => XmpSidecar.read(`<rdf:Description xmp:Rating=${value}/>`);
    expect([read('"7"'), read("'3'"), read('" 2 "'), read('"2.5"'), read('"none"'), read('""')])
      .toEqual([r(5), r(3), r(2), r(3), r(0), r(0)]);
    expect([lightroom, '<rdf:Description rawboy:Pick="1"/>', '<rdf:Description/>'].map(XmpSidecar.hasRating)).toEqual([true, true, false]);
  });
});

describe("RawBoy's edits", () => {
  test("only adds its own field to another app's sidecar", () => {
    const json = '{"format":"rawboy-edit","version":1,"values":{"exposure":0.5}}';
    const out = XmpSidecar.writeDevelop(lightroom, json);
    expect(XmpSidecar.readDevelop(out)).toBe(json);
    expect(out.replace(/\n\s+xmlns:rawboy="[^"]+"\n\s+rawboy:Develop="[^"]*"/, '')).toBe(lightroom);
    expect(XmpSidecar.readDevelop(XmpSidecar.writeDevelop(out, null))).toBeNull();
    expect(XmpSidecar.read(out)).toEqual(r(2));
  });

  test('replaces in place and escapes the JSON', () => {
    const odd = `{"a":"x & <y> \\"z\\" 'q' $& $1"}`;
    const first = XmpSidecar.writeDevelop(null, odd);
    expect(first).not.toContain('<y>');
    expect(XmpSidecar.readDevelop(first)).toBe(odd);
    expect(XmpSidecar.writeDevelop(first, odd)).toBe(first);
    const second = XmpSidecar.writeDevelop(first, '{}');
    expect(second.split('rawboy:Develop')).toHaveLength(2);
    expect(XmpSidecar.readDevelop(second)).toBe('{}');
    // The element form (darktable writes elements) is changed in place.
    const element = '<rdf:Description rdf:about=""><rawboy:Develop>{&quot;x&quot;:1}</rawboy:Develop></rdf:Description>';
    expect(XmpSidecar.readDevelop(element)).toBe('{"x":1}');
    expect(XmpSidecar.writeDevelop(element, '{}'))
      .toBe('<rdf:Description rdf:about=""><rawboy:Develop>{}</rawboy:Develop></rdf:Description>');
  });

  test('entities', () => {
    const read = (value: string) => XmpSidecar.readDevelop(`<rdf:Description rawboy:Develop="${value}"/>`);
    // Numeric entities and mixed-case names.
    expect(read('&#65;&#x42;&AMP;&bogus;')).toBe('AB&&bogus;');
    // What names no character stays, instead of failing the whole sidecar.
    expect(read('&#x110000;&#xD800;&#x1F4F7;')).toBe('&#x110000;&#xD800;📷');
    // Unescaped once only.
    expect(read('&amp;lt;')).toBe('&lt;');
  });

  test('Auto settings are a field of their own', () => {
    const json = '{"format":"rawboy-auto","mode":"film"}';
    const out = XmpSidecar.writeAuto(lightroom, json);
    expect(XmpSidecar.readAuto(out)).toBe(json);
    expect(XmpSidecar.readDevelop(out)).toBeNull();
    expect(XmpSidecar.readAuto(XmpSidecar.writeAuto(out, null))).toBeNull();
    expect(XmpSidecar.readAuto(lightroom)).toBeNull();
    expect(XmpSidecar.readAuto('<rdf:Description rawboy:Auto=""/>')).toBeNull();
  });

  test('megabytes of brush strokes', () => {
    const json = `{"format":"rawboy-edit","version":1,"values":{"points":[${'0.12345,'.repeat(500_000)}1]}}`;
    const text = XmpSidecar.writeDevelop(null, json);
    expect(XmpSidecar.readDevelop(text) === json).toBe(true);
    expect(XmpSidecar.write(text, r(3)).length).toBeGreaterThan(json.length);
    expect(DevelopEdits.geometry(json)).toEqual(DevelopGeometry.none);
  });
});

test('refuses text that is no sidecar', () => {
  expect(() => XmpSidecar.write('hello', r(2))).toThrow(NotASidecarError);
  expect(() => XmpSidecar.writeDevelop('hello', '{}')).toThrow(NotASidecarError);
  expect(() => XmpSidecar.writeAuto('hello', '{}')).toThrow(NotASidecarError);
});

test("which of the folder's files is the sidecar", () => {
  const names = ['IMG_1.RAF'];
  expect(PhotoSidecar.nameFor('IMG_1.RAF', names)).toBe('IMG_1.xmp'); // new
  names.push('IMG_1.RAF.xmp');
  expect(PhotoSidecar.nameFor('IMG_1.RAF', names)).toBe('IMG_1.RAF.xmp'); // darktable's
  names.push('img_1.XMP');
  expect(PhotoSidecar.nameFor('IMG_1.RAF', names)).toBe('img_1.XMP'); // NAME.xmp wins, any case
});

// The sidecars other apps and RawBoy's web write, shared with the Swift tests and RawBoy's engine tests.
describe('Fixtures/Xmp', () => {
  const folder = new URL('../../../../../Packages/Tests/RawBoyBrowseKitTests/Fixtures/Xmp/', import.meta.url);
  const text = (name: string) => readFileSync(new URL(name, folder), 'utf8');
  type Expected = Rating & { orientation: number | null; develop: string | null; auto: string | null };
  const fixtures = Object.entries(JSON.parse(text('expected.json')) as Record<string, Expected>)
    .map(([name, { stars, flag, ...fields }]) => ({ name, text: text(name), rating: r(stars, flag), ...fields }));

  test('there are some', () => expect(fixtures.length).toBeGreaterThanOrEqual(5));

  test.each(fixtures)('$name reads as expected', (f) => {
    expect(XmpSidecar.read(f.text)).toEqual(f.rating);
    expect(XmpSidecar.readOrientation(f.text)).toBe(f.orientation);
    expect(XmpSidecar.readDevelop(f.text)).toBe(f.develop);
    expect(XmpSidecar.readAuto(f.text)).toBe(f.auto);
  });

  test.each(fixtures)('$name: writing what is there changes nothing', (f) => {
    expect(XmpSidecar.write(f.text, f.rating)).toBe(f.text);
    expect(XmpSidecar.writeOrientation(f.text, f.orientation)).toBe(f.text);
    expect(XmpSidecar.writeDevelop(f.text, f.develop)).toBe(f.text);
    expect(XmpSidecar.writeAuto(f.text, f.auto)).toBe(f.text);
  });

  test.each(fixtures)('$name: a rating change touches only the rating', (f) => {
    const other = r(f.rating.stars === 3 ? 4 : 3, f.rating.flag === 'reject' ? null : f.rating.flag);
    const changed = XmpSidecar.write(f.text, other);
    expect(XmpSidecar.read(changed)).toEqual(other);
    expect(XmpSidecar.readOrientation(changed)).toBe(f.orientation);
    expect(XmpSidecar.readDevelop(changed)).toBe(f.develop);
    expect(XmpSidecar.readAuto(changed)).toBe(f.auto);
    expect(XmpSidecar.write(changed, f.rating)).toBe(f.text);
  });

  test.each(fixtures.filter((f) => f.develop === null && f.auto === null))('$name: our edits leave the rest alone', (f) => {
    const json = '{"format":"rawboy-edit","version":1,"values":{"exposure":0.5}}';
    const out = XmpSidecar.writeAuto(XmpSidecar.writeDevelop(f.text, json), '{}');
    expect(XmpSidecar.readDevelop(out)).toBe(json);
    expect(XmpSidecar.read(out)).toEqual(f.rating);
    expect(out.replace(/\n\s+(rawboy:(Develop|Auto)|xmlns:rawboy)="[^"]*"/g, '')).toBe(f.text);
    expect(XmpSidecar.writeDevelop(out, null)).not.toContain('rawboy:Develop');
  });

  test('a new geometry keeps every other key byte for byte', () => {
    const web = fixtures.find((f) => f.name === 'web-develop.xmp')!;
    const json = XmpSidecar.readDevelop(web.text)!;
    const before = DevelopEdits.geometry(json)!;
    expect(before).toEqual({ ...DevelopGeometry.none, rotation: 1, crop: { left: 0.1, top: 0.05, right: 0.9, bottom: 0.8 } });
    // Writing what is there changes nothing.
    expect(DevelopEdits.write(json, before)).toBe(json);
    // A new crop and turn: the other keys, in the sidecar too, are the same bytes.
    const after = { ...before, rotation: 3, mirrored: true, crop: { left: 0.2, top: 0, right: 1, bottom: 0.7 } };
    const out = DevelopEdits.write(json, after)!;
    expect(DevelopEdits.geometry(out)).toEqual(after);
    const kept = [
      '"toneMapper":"filmic","exposure":0.7,',
      '"masks":[{"name":"Sky & <sea>","enabled":true,"opacity":100,"invert":false,"shape":{"kind":"brush"},"strokes":[{"erase":false,"auto":true,"radius":0.04,"hardness":60,"flow":80,"points":[0.12346,0.2,0.33333,0.4,0.5,0.6]},{"erase":true,"radius":1e-7,"points":[0.30000000000000004,1.0]}]}],',
      '"healSpots":[{"x":0.4,"y":0.5,"radius":0.0004,"source":null,"path":[]}],',
      '"lut":"portra400"',
    ];
    for (const part of kept) expect(out).toContain(part);
    expect(out.startsWith('{"format":"rawboy-edit","version":1,"values":{')).toBe(true);
    // Taking the geometry away leaves exactly the other keys.
    const bare = DevelopEdits.write(out, DevelopGeometry.none)!;
    for (const part of kept) expect(bare).toContain(part);
    for (const key of ['rotation', 'flipHorizontal', 'crop']) expect(bare).not.toContain(key);
    expect(DevelopEdits.geometry(bare)).toEqual(DevelopGeometry.none);
    // And through the sidecar text, the rest of the sidecar is untouched too.
    const sidecar = XmpSidecar.writeDevelop(web.text, out);
    expect(XmpSidecar.readDevelop(sidecar)).toBe(out);
    expect(XmpSidecar.readAuto(sidecar)).toBe(web.auto);
    expect(XmpSidecar.read(sidecar)).toEqual(web.rating);
  });
});
