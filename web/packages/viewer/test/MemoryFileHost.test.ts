import { expect, test } from 'vitest';
import { fileHostContract } from '../src/host/contract.ts';
import { MemoryFileHost } from '../src/host/index.ts';

for (const windows of [false, true]) {
  fileHostContract(`MemoryFileHost${windows ? ' as Windows' : ''}`, async () => {
    const host = new MemoryFileHost({ windows });
    const folder = host.paths.join(host.root, 'Photos');
    await host.mkdir(folder);
    return { host, folder };
  });
}

test('as Windows, a name in another case is the same file', async () => {
  const host = new MemoryFileHost({ windows: true });
  await host.writeFileAtomic('C:\\IMG_1.JPG', new Uint8Array([1]));
  await host.writeFileAtomic('C:\\img_1.jpg', new Uint8Array([2]));
  expect((await host.listFolder('C:\\')).map((e) => e.name)).toEqual(['IMG_1.JPG']);
  await expect(host.copy('C:\\IMG_1.JPG', 'C:\\img_1.JPG')).rejects.toMatchObject({ code: 'exists' });
});

test('listing and stat read no contents; reading downloads a placeholder', async () => {
  const host = new MemoryFileHost();
  await host.writeFileAtomic('/a.dng', new Uint8Array([1]));
  host.setOnlineOnly('/a.dng');
  expect((await host.listFolder('/'))[0].onlineOnly).toBe(true);
  expect((await host.stat('/a.dng')).onlineOnly).toBe(true);
  expect(host.reads).toEqual([]);
  await host.readRange('/a.dng', 0, 1);
  expect(host.reads).toEqual(['/a.dng']);
  expect((await host.stat('/a.dng')).onlineOnly).toBe(false);
});

test('abilities can be taken away', async () => {
  const host = new MemoryFileHost({ can: { recycle: false, write: false } });
  await expect(host.recycle(['/a'])).rejects.toMatchObject({ code: 'unsupported' });
  await expect(host.writeFileAtomic('/a', new Uint8Array())).rejects.toMatchObject({ code: 'unsupported' });
});
