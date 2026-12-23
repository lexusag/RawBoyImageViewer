import { expect, test } from 'vitest';
import { Updates, type FoundUpdate } from '../../app/Updates.ts';
import type { QuitQuestion } from '../../src/host/index.ts';

const lines = (updates: Updates) => {
  const seen: (string | undefined)[] = [];
  updates.subscribe(() => seen.push(updates.line?.text));
  return seen;
};
function update(done: string[]): FoundUpdate {
  return {
    version: '2.0.0',
    download: async (onEvent) => {
      done.push('download');
      onEvent?.({ event: 'Started', data: { contentLength: 200 } });
      onEvent?.({ event: 'Progress', data: { chunkLength: 100 } });
      onEvent?.({ event: 'Finished' });
    },
    install: async () => void done.push('install'),
  };
}

test('says nothing at launch when there is nothing, and always answers when asked', async () => {
  let isOnline = true;
  const updates = new Updates(async () => {
    if (!isOnline) throw new Error('offline');
    return null;
  }, async () => null);
  const seen = lines(updates);
  await updates.look(false);
  isOnline = false;
  await updates.look(false);
  expect(seen).toEqual([]);
  await updates.look(true);
  expect(updates.line?.text).toBe('Couldn’t check for updates. Try again later.');
  isOnline = true;
  await updates.look(true);
  expect(updates.line).toEqual({ text: 'This is the newest version.', action: null, isBusy: false });
  updates.close();
  expect(updates.line).toBeNull();
});

test('installs only when told to, and not while something would be lost', async () => {
  const done: string[] = [];
  let question: QuitQuestion | null = { message: 'Photos are still being exported.', confirmLabel: 'Quit Anyway' };
  const updates = new Updates(async () => update(done), async () => question);
  await updates.look(false);
  expect(updates.line).toEqual({ text: 'RawBoy Viewer 2.0.0 is available.', action: 'Update and Restart', isBusy: false });
  expect(done).toEqual([]);

  const seen = lines(updates);
  await updates.install();
  expect(seen.slice(-2)).toEqual(['Downloading 2.0.0: 50%', 'Photos are still being exported.']);
  expect(done).toEqual(['download']);
  question = null;
  await updates.install();
  // What was downloaded is still there.
  expect(done).toEqual(['download', 'install']);
  expect(updates.line).toEqual({ text: 'Installing 2.0.0…', action: null, isBusy: true });
});

test('offers it again when it fails', async () => {
  const updates = new Updates(async () => ({ ...update([]), install: async () => { throw new Error('signature'); } }), async () => null);
  await updates.look(true);
  await updates.install();
  expect(updates.line).toEqual({ text: 'The update couldn’t be installed.', action: 'Try Again', isBusy: false });
});
