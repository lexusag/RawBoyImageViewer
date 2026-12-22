import { describe, expect, test } from 'vitest';
import {
  PhotoGroups, RenameItem, RenamePlan, RenameReplace, RenameTemplate, type RenameContext,
} from '../../src/kit/index.ts';

const { apply } = RenameTemplate;
const context: RenameContext = {
  fileName: 'IMG_1234.CR2', camera: 'Canon EOS R5', iso: 400, date: '2026:11:11 14:30:05', folder: 'Trip', index: 7,
};
const replacing = (find: string, replace: string, more: Partial<RenameReplace> = {}): RenameReplace =>
  ({ ...RenameReplace.none, find, replace, ...more });

describe('templates', () => {
  test('hashes are zero-padded counters', () => {
    expect(apply('#', context)).toBe('7');
    expect(apply('##', context)).toBe('07');
    expect(apply('###', context)).toBe('007');
    expect(apply('a_###_b_#', context)).toBe('a_007_b_7');
  });

  test("a counter wider than its hashes isn't cut", () => {
    expect(apply('##', { ...context, index: 1234 })).toBe('1234');
  });

  test('keywords are case-insensitive', () => {
    expect(apply('{NAME}-{Iso}', context)).toBe('IMG_1234-400');
    expect(apply('{camera} {folder}', context)).toBe('Canon EOS R5 Trip');
  });

  test('date keywords', () => {
    expect(apply('{date}_{time}', context)).toBe('2026-11-11_14-30-05');
    expect(apply('{yy}{month}{day}-{hour}{minute}{second}', context)).toBe('261111-143005');
  });

  test('missing values are left out and unknown words stay', () => {
    expect(apply('a{lens}b', context)).toBe('ab');
    expect(apply('{nmae}', context)).toBe('{nmae}');
    expect(apply('x{date}y', { ...context, date: null })).toBe('xy');
  });

  test('illegal characters become underscores', () => {
    expect(apply('a/b:c', context)).toBe('a_b_c');
    expect(RenameTemplate.sanitize('  .name. ')).toBe('name');
    expect(RenameTemplate.sanitize('CON')).toBe('_CON');
  });

  test('typed names keep hashes and braces', () => {
    expect(apply('Shot #3 {a}', context, true)).toBe('Shot #3 {a}');
    expect(apply('a/b', context, true)).toBe('a_b');
  });

  test('an empty template means the original name', () => {
    expect(apply('  ', context)).toBe('IMG_1234');
  });

  test('nothing left is empty', () => {
    expect(apply('{lens}', context)).toBe('');
  });

  // Not in the Swift tests.

  test('every keyword offered is one, and a word of JavaScript is not', () => {
    const full = { ...context, lens: 'RF 50mm' };
    for (const { token } of RenameTemplate.keywords) expect(apply(token, full)).not.toMatch(/[{}#]|^$/);
    expect(apply('{constructor}{}{a{name}', context)).toBe('{constructor}{}{aIMG_1234');
  });

  test('long names are cut between characters, not inside them', () => {
    const family = '👩‍👩‍👧';
    expect(RenameTemplate.sanitize('a'.repeat(200))).toBe('a'.repeat(150));
    expect(RenameTemplate.sanitize('a'.repeat(149) + family + family)).toBe('a'.repeat(149) + family);
    expect(RenameTemplate.sanitize('a'.repeat(149) + ' b')).toBe('a'.repeat(149));
  });
});

describe('plans', () => {
  const photo = (...names: string[]) => {
    const group = PhotoGroups.group(names)[0]!;
    return { group, context: { fileName: group.main } };
  };
  type Rename = Parameters<typeof RenamePlan.make>[0];
  const plan = (photos: Rename['photos'], template: string, more: Partial<Rename> = {}) =>
    RenamePlan.make({ photos, template, start: 1, existing: [], ...more });
  const mains = (items: RenameItem[]) => items.map(RenameItem.newMain);

  test('numbers in order from the start', () => {
    const items = plan([photo('A.CR2'), photo('B.CR2')], 'trip_###', { start: 8, existing: ['A.CR2', 'B.CR2'] });
    expect(mains(items)).toEqual(['trip_008.CR2', 'trip_009.CR2']);
    expect(RenamePlan.canApply(items)).toBe(true);
  });

  test('companions and sidecars follow', () => {
    const [item] = plan([photo('IMG_1.CR2', 'IMG_1.JPG', 'IMG_1.CR2.xmp', 'IMG_1.xmp', 'IMG_1_01.CR2.xmp')], 'x');
    expect(item!.files.map((f) => f.new)).toEqual(['x.CR2', 'x.JPG', 'x.CR2.xmp', 'x.xmp', 'x_01.CR2.xmp']);
  });

  test('a taken name blocks', () => {
    const items = plan([photo('A.CR2')], 'B', { existing: ['A.CR2', 'B.CR2'] });
    expect(items[0]!.status).toEqual({ kind: 'conflict', reason: 'B.CR2 already exists' });
    expect(RenamePlan.canApply(items)).toBe(false);
  });

  test('the same name for two photos blocks', () => {
    const items = plan([photo('A.CR2'), photo('B.CR2')], 'same', { existing: ['A.CR2', 'B.CR2'] });
    for (const { status } of items) expect(status).toEqual({ kind: 'conflict', reason: 'Same name as another photo' });
  });

  test('shifting names within the selection is fine', () => {
    // 1 → 2 and 2 → 3: 2 is taken, but by a photo that moves away.
    const items = plan([photo('P1.CR2'), photo('P2.CR2')], 'P#', { start: 2, existing: ['P1.CR2', 'P2.CR2'] });
    expect(mains(items)).toEqual(['P2.CR2', 'P3.CR2']);
    expect(RenamePlan.canApply(items)).toBe(true);
  });

  test('changing only the case is allowed', () => {
    expect(plan([photo('img_1.cr2')], 'IMG_1', { existing: ['img_1.cr2'] })[0]!.status).toEqual({ kind: 'ok' });
  });

  test('unchanged and empty', () => {
    const items = plan([photo('A.CR2')], '{name}', { existing: ['A.CR2'] });
    expect(items[0]!.status).toEqual({ kind: 'unchanged' });
    expect(RenamePlan.canApply(items)).toBe(false);
    const empty = plan([photo('A.CR2')], '{lens}', { existing: ['A.CR2'] });
    expect(empty[0]!.status).toEqual({ kind: 'conflict', reason: 'Empty name' });
  });

  test('a replace on the result or on the original name', () => {
    const result = plan([photo('IMG_1.CR2')], '{name}_{date}', { replace: replacing('IMG', 'Trip') });
    expect(mains(result)).toEqual(['Trip_1_.CR2']);
    // On the original name only: the template's own text is left alone.
    const original = plan([photo('IMG_1.CR2')], 'IMG-{name}', { replace: replacing('IMG', 'Trip', { target: 'original' }) });
    expect(mains(original)).toEqual(['IMG-Trip_1.CR2']);
  });

  test('a replaced original name keeps the dots in its stem', () => {
    const items = plan([photo('IMG_1.CR2')], '{name}', { replace: replacing('IMG_', 'v1.2-', { target: 'original' }) });
    expect(mains(items)).toEqual(['v1.2-1.CR2']);
  });

  test('a replace combines with numbers and still blocks collisions', () => {
    const items = plan([photo('A1.CR2'), photo('A2.CR2')], '{name}', { replace: replacing('\\d', '', { regex: true }) });
    for (const { status } of items) expect(status).toEqual({ kind: 'conflict', reason: 'Same name as another photo' });
    const typed = plan([photo('A1.CR2')], 'A1', { existing: ['A1.CR2'], literal: true, replace: replacing('A', 'B') });
    expect(mains(typed)).toEqual(['B1.CR2']);
  });

  test('a bad regular expression leaves the plan alone', () => {
    expect(mains(plan([photo('A.CR2')], 'x', { replace: replacing('[', 'y', { regex: true }) }))).toEqual(['x.CR2']);
  });

  test('what a replace gives is made safe', () => {
    expect(mains(plan([photo('A.CR2')], 'a-b', { replace: replacing('-', '/') }))).toEqual(['a_b.CR2']);
  });

  // Not in the Swift tests.
  test('a sidecar whose accents are written the other way follows its photo', () => {
    const [item] = plan([photo('Caf\u00e9.CR2', 'CAFE\u0301.CR2.xmp')], 'x');
    expect(item!.files.map((f) => f.new)).toEqual(['x.CR2', 'x.CR2.xmp']);
  });
});

describe('find and replace', () => {
  const replaced = (text: string, ...args: Parameters<typeof replacing>) => RenameReplace.apply(replacing(...args), text);

  test('plain text is case-insensitive unless asked', () => {
    expect(replaced('IMG_1 img_2', 'img', 'Trip')).toBe('Trip_1 Trip_2');
    expect(replaced('IMG_1 img_2', 'img', 'Trip', { caseSensitive: true })).toBe('IMG_1 Trip_2');
  });

  test("plain text takes a regular expression's characters literally", () => {
    expect(replaced('a(1)b', '(1)', '$1')).toBe('a$1b');
    expect(RenameReplace.error(replacing('(1)', '$1'))).toBeNull();
  });

  test('a regular expression uses its groups', () => {
    expect(replaced('IMG_0042', 'IMG_(\\d+)', 'Trip-$1', { regex: true })).toBe('Trip-0042');
  });

  test('an invalid regular expression is reported and changes nothing', () => {
    expect(RenameReplace.error(replacing('(', 'x', { regex: true }))).toBe('Not a valid regular expression');
    expect(replaced('a(b', '(', 'x', { regex: true })).toBe('a(b');
    // Plain text may hold the same characters.
    expect(RenameReplace.error(replacing('(', 'x'))).toBeNull();
  });

  test('an empty find does nothing', () => {
    expect(RenameReplace.isActive(replacing('', 'x'))).toBe(false);
    expect(replaced('abc', '', 'x')).toBe('abc');
  });

  // Not in the Swift tests: JavaScript's own rules differ from the Mac app's here.

  test("the replacement is written the Mac app's way", () => {
    const regex = (replace: string, find = '(b)(z)?') => replaced('abc', find, replace, { regex: true });
    expect(regex('[$0]')).toBe('a[b]c');
    expect(regex('$&$$\\$1\\\\')).toBe('a$&$$$1\\c');
    expect(regex('<$2$7>')).toBe('a<>c'); // a group that matched nothing, and one that isn't there
    expect(regex('$10')).toBe('ab0c'); // two groups, so one digit
    expect(replaced('abcdefghij', '(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)', '$10$1', { regex: true })).toBe('ja');
  });

  test('needless backslashes and whole characters', () => {
    expect(replaced('a-b_c', '\\-|[\\_\\-]', '+', { regex: true })).toBe('a+b+c');
    expect(replaced('a.b', 'a\\.', '', { regex: true })).toBe('b');
    expect(replaced('📷1', '^.', 'x', { regex: true })).toBe('x1');
    expect(replaced('ФОТО_1', 'фото', 'Trip')).toBe('Trip_1');
  });
});
