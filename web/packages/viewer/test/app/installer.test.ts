import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PhotoFileType } from '../../src/kit/index.ts';

test('the installer offers the app for every type of photo, and not for videos', () => {
  const hooks = readFileSync(new URL('../../../../../windows/app/installer/hooks.nsh', import.meta.url), 'utf8');
  const offered = [...hooks.matchAll(/!insertmacro \$\{DO\} "(\w+)"/g)].map(([, type]) => type);
  expect(offered.sort()).toEqual([...PhotoFileType.rawExtensions, ...PhotoFileType.displayExtensions].sort());
});
