import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PhotoGroups, PhotoOrder, SelectionSummary } from '../../src/kit/index.ts';

// Shared with the Swift tests (`NamesFixtureTests.swift`), where Foundation gives these orders and texts.
const fixture = JSON.parse(readFileSync(
  new URL('../../../../../Packages/Tests/RawBoyBrowseKitTests/Fixtures/names.json', import.meta.url), 'utf8',
)) as { compareNames: string[]; naturalOrder: string[]; fileSizes: Record<string, string> };

test('names compare as in the fixture', () => {
  expect(fixture.compareNames.toReversed().sort(PhotoOrder.compareNames)).toEqual(fixture.compareNames);
});

test("groups are in the fixture's order", () => {
  expect(PhotoGroups.group(fixture.naturalOrder.toReversed()).map((g) => g.main)).toEqual(fixture.naturalOrder);
});

test('sizes read as in the fixture', () => {
  for (const [bytes, text] of Object.entries(fixture.fileSizes)) {
    expect(SelectionSummary.text({ files: 1, folders: 0, bytes: Number(bytes) })).toBe(`1 file selected · ${text}`);
  }
});
