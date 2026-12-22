/**
 * Random access to a file's bytes, so parsers read only what they need (a preview's few kilobytes of markers, not a 60 MB
 * raw). Reads past the end give fewer bytes; a file that can't be read rejects.
 */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

/** Bytes in memory (tests, small files). */
export class BytesSource implements ByteSource {
  readonly bytes: Uint8Array<ArrayBuffer>;

  constructor(bytes: Uint8Array<ArrayBuffer>) {
    this.bytes = bytes;
  }

  get size(): number {
    return this.bytes.length;
  }

  async read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    return offset < 0 || length <= 0 ? new Uint8Array() : this.bytes.subarray(offset, offset + length);
  }
}

const BLOCK_SIZE = 1 << 16;
const MAX_BLOCKS = 64;

/**
 * A file of [size] bytes behind [readRange] (a host's, with the path filled in), read through 64 KB blocks kept for the
 * source's lifetime: parsers make many small reads close together, and each trip to the host costs far more than its bytes.
 */
export class FileSource implements ByteSource {
  readonly size: number;
  private readonly readRange: (start: number, length: number) => Promise<Uint8Array<ArrayBuffer>>;
  private readonly blocks = new Map<number, Promise<Uint8Array<ArrayBuffer>>>();

  constructor(size: number, readRange: (start: number, length: number) => Promise<Uint8Array<ArrayBuffer>>) {
    this.size = size;
    this.readRange = readRange;
  }

  async read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    if (offset < 0 || length <= 0 || offset >= this.size) return new Uint8Array();
    const end = Math.min(offset + length, this.size);
    // Large reads (a whole preview) go straight to the file.
    if (end - offset > BLOCK_SIZE * 4) return this.readRange(offset, end - offset);
    const out = new Uint8Array(end - offset);
    let at = offset;
    while (at < end) {
      const index = Math.floor(at / BLOCK_SIZE);
      const start = at - index * BLOCK_SIZE;
      const part = (await this.block(index)).subarray(start, start + end - at);
      // The file is shorter than it was when its size was read.
      if (part.length === 0) return out.subarray(0, at - offset);
      out.set(part, at - offset);
      at += part.length;
    }
    return out;
  }

  private block(index: number): Promise<Uint8Array<ArrayBuffer>> {
    const kept = this.blocks.get(index);
    if (kept) return kept;
    if (this.blocks.size >= MAX_BLOCKS) this.blocks.clear();
    const start = index * BLOCK_SIZE;
    const block = this.readRange(start, Math.min(BLOCK_SIZE, this.size - start));
    this.blocks.set(index, block);
    // A failed read is not kept, so the next one tries again.
    block.catch(() => this.blocks.get(index) === block && this.blocks.delete(index));
    return block;
  }
}

// Reading numbers from bytes: out of range reads as 0, so truncated files parse as "nothing found".

export const u8 = (b: Uint8Array, at: number): number => b[at] ?? 0;

export const u16 = (b: Uint8Array, at: number, le: boolean): number =>
  (le ? u8(b, at) | (u8(b, at + 1) << 8) : (u8(b, at) << 8) | u8(b, at + 1));

export const u32 = (b: Uint8Array, at: number, le: boolean): number =>
  (le ? u16(b, at, true) + u16(b, at + 2, true) * 0x10000 : u16(b, at, false) * 0x10000 + u16(b, at + 2, false));

/** Big-endian; what a number can't hold exactly is far past the end of any file. */
export const u64be = (b: Uint8Array, at: number): number => u32(b, at, false) * 2 ** 32 + u32(b, at + 4, false);

/** The characters from [from] to [to], or '' when they aren't all there. */
export const ascii = (b: Uint8Array, from: number, to: number): string =>
  (to <= b.length ? String.fromCharCode(...b.subarray(from, to)) : '');
