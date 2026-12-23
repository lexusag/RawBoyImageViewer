import { MemoryFileHost } from '../src/host/index.ts';
import { XmpSidecar } from '../src/kit/index.ts';

/** A small JPEG of its own colour, with [label] on it. */
async function jpeg(hue: number, label: string, [width, height]: readonly [number, number]): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, `hsl(${hue} 45% 62%)`);
  sky.addColorStop(1, `hsl(${(hue + 50) % 360} 35% 22%)`);
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#ffffffcc';
  context.font = `${height / 5}px sans-serif`;
  context.fillText(label, width / 12, height / 1.2);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return new Uint8Array(await blob.arrayBuffer());
}

/** A Fujifilm raw with nothing in it but [preview]. */
function raw(preview: Uint8Array): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(100 + preview.length);
  file.set(new TextEncoder().encode('FUJIFILMCCD-RAW '));
  new DataView(file.buffer).setUint32(84, 100);
  new DataView(file.buffer).setUint32(88, preview.length);
  file.set(preview, 100);
  return file;
}

/** A disk with a trip of 60 photos, RAW + JPEG pairs, ratings and subfolders, and a folder of 5,000. */
export async function storyDisk(): Promise<MemoryFileHost> {
  const disk = new MemoryFileHost({ windows: true, can: { reveal: true } });
  disk.reveal = async (path) => console.log('Show in File Explorer:', path);
  const pictures = 'C:\\Users\\Me\\Pictures';
  disk.places = async () => [{ kind: 'pictures', name: 'Pictures', path: pictures }, { kind: 'drive', name: 'Windows (C:)', path: 'C:\\' }];
  for (const folder of ['Lisbon 2026\\Day 1', 'Lisbon 2026\\Day 2\\Edits', 'Empty', 'Five thousand']) await disk.mkdir(`${pictures}\\${folder}`);

  // Large enough for the viewer to zoom into.
  const large = await Promise.all(Array.from({ length: 12 }, (_, i) => jpeg((i * 47) % 360, `${i + 1}`, i % 5 === 3 ? [2000, 3000] : [3000, 2000])));
  const looks = await Promise.all(Array.from({ length: 40 }, (_, i) => jpeg((i * 47) % 360, `${i + 1}`, i % 5 === 3 ? [400, 600] : [600, 400])));
  const encoder = new TextEncoder();
  for (let i = 0; i < 60; i++) {
    const stem = `${pictures}\\Lisbon 2026\\DSC${String(4200 + i)}`;
    await disk.writeFileAtomic(`${stem}.jpg`, large[i % large.length]);
    if (i % 4 === 0) await disk.writeFileAtomic(`${stem}.raf`, raw(large[i % large.length]));
    if (i % 3 === 0) {
      const rating = { stars: i % 6, flag: i % 9 === 0 ? 'pick' as const : i % 15 === 3 ? 'reject' as const : null };
      const text = XmpSidecar.write(null, rating);
      await disk.writeFileAtomic(`${stem}.xmp`, encoder.encode(text) as Uint8Array<ArrayBuffer>);
    }
  }
  disk.setOnlineOnly(`${pictures}\\Lisbon 2026\\DSC4205.jpg`);
  for (let i = 0; i < 5000; i++) {
    await disk.writeFileAtomic(`${pictures}\\Five thousand\\IMG_${String(i).padStart(4, '0')}.jpg`, looks[i % looks.length]);
  }
  return disk;
}
