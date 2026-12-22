import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DesignTokens } from '../../src/kit/index.ts';

const swift = readFileSync(
  new URL('../../../../../Packages/Sources/RawBoyBrowseKit/DesignTokens.swift', import.meta.url), 'utf8');

/** Every `static let` of the Swift tokens by its group: colours as #rrggbb, sizes as numbers. */
function swiftTokens(): Record<string, unknown> {
  const tokens: Record<string, Record<string, unknown>> = {};
  let group: Record<string, unknown> = tokens;
  for (const line of swift.split('\n')) {
    const name = /^ {4}public enum (\w+)/.exec(line)?.[1];
    if (name) tokens[name[0]!.toLowerCase() + name.slice(1)] = group = {};
    if (line === '    }') group = tokens;
    const token = /static let (\w+): \w+ = (?:0x([0-9A-F]{6})|([\d.]+))$/.exec(line);
    if (token) group[token[1]!] = token[2] ? `#${token[2].toLowerCase()}` : Number(token[3]);
  }
  return tokens;
}

test("the tokens are the Mac app's", () => {
  expect(DesignTokens).toEqual(swiftTokens());
});

test("the colours are RawBoy's", () => {
  expect(DesignTokens.colour).toEqual({
    inkBlack: '#121212',
    graphiteSurface: '#1c1c1e',
    graphiteRaised: '#26262a',
    hairline: '#333338',
    paperWhite: '#ececec',
    ashMuted: '#9a9aa2',
    safelightAmber: '#e8a33d',
    amberInk: '#1a1206',
    warningRed: '#ff6b6b',
  });
});
