import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { helpSections } from '../../src/ui/help/HelpContent.ts';

const all = { canDevelop: true, canSendToRawBoy: true, canFillScreen: true };
const NAMES: Record<string, string> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', PageUp: 'PgUp', PageDown: 'PgDn', Delete: 'Del', Escape: 'Esc',
  BracketLeft: '[', BracketRight: ']', Equal: '+', NumpadAdd: '+', Minus: '−', NumpadSubtract: '−', NumpadEnter: 'Enter',
};
const nameOf = (code: string) => NAMES[code] ?? code.replace(/^(Key|Digit)/, '');

/** The codes of the keys that [file] takes. */
const codesIn = (file: string) => {
  const source = readFileSync(new URL(`../../src/ui/${file}/keys.ts`, import.meta.url), 'utf8');
  return [...new Set(source.match(/\b(Key[A-Z]|Arrow\w+|Page(Up|Down)|Home|End|Tab|Space|Enter|NumpadEnter|Numpad(Add|Subtract)|Escape|Delete|Backspace|F\d+|Equal|Minus|Bracket\w+)\b/g))];
};

test.each([['browser', ['Browser', 'Rating (browser and viewer)']], ['viewer', ['Viewer', 'Rating (browser and viewer)', 'Edges of the viewer']]])(
  'has every key of the %s', (file, titles) => {
    const keys = helpSections(all).filter(({ title }) => titles.includes(title)).flatMap(({ items }) => items.map((item) => item.keys)).join(' · ');
    const words = new Set(keys.split(/ · | – |[ +]/));
    if (keys.includes('+ ·')) words.add('+');
    if (keys.includes('Arrows')) for (const arrow of ['←', '→', '↑', '↓']) words.add(arrow);
    const codes = codesIn(file);
    expect(codes.length).toBeGreaterThan(15);
    expect(codes.map(nameOf).filter((name) => !words.has(name))).toEqual([]);
  },
);

test('leaves out what isn’t there', () => {
  const texts = (abilities: Parameters<typeof helpSections>[0]) => helpSections(abilities).flatMap(({ items }) => items.map(({ keys, text }) => `${keys}: ${text}`)).join('\n');
  expect(texts(all)).toContain('E: Open in RawBoy Desktop');
  const few = texts({ canDevelop: false, canSendToRawBoy: false, canFillScreen: false });
  expect(few).not.toContain('RawBoy Desktop');
  expect(few).not.toMatch(/^R: |^F · F11/m);
  expect(few).toContain('E: Open with another program');
});
