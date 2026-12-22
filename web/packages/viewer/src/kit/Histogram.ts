/** 8-bit pixels: RGBA without gaps between the rows (a canvas' `ImageData`) unless told otherwise. */
export interface Pixels {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow?: number;
  readonly bytesPerPixel?: number;
  /** Where red, green and blue are in a pixel (BGRA: 2, 1, 0). */
  readonly offsets?: readonly [red: number, green: number, blue: number];
}

/**
 * A photo's red, green and blue levels, with the share of clipped highlights and crushed shadows. The same bins and
 * clipping rules as RawBoy's `Histogram` (Histogram.kt / .swift / .ts), so both apps warn about the same pixels.
 */
export interface Histogram {
  readonly red: Uint32Array;
  readonly green: Uint32Array;
  readonly blue: Uint32Array;
  /** Fraction 0 to 1 of pixels with a channel at 255. */
  readonly highlights: number;
  /** Fraction 0 to 1 of pixels with every channel at 1 or below. */
  readonly shadows: number;
  /** Largest bin, ignoring the two end bins (a clipped spike there would flatten everything else). */
  readonly peak: number;
}

const bins = 64;

/** Calls [use] with the place of each pixel's first byte and its warning. */
function classifyAll(pixels: Pixels, use: (at: number, pixel: ClipPixel, index: number) => void): void {
  const { data, width, height, bytesPerPixel = 4, offsets: [red, green, blue] = [0, 1, 2] } = pixels;
  const { bytesPerRow = width * bytesPerPixel } = pixels;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * bytesPerRow + x * bytesPerPixel;
      use(at, ClipWarning.classify(data[at + red]!, data[at + green]!, data[at + blue]!), y * width + x);
    }
  }
}

export const Histogram = {
  bins,
  /** Shown as clipped from this share of the photo (0.1%): a few stray pixels aren't worth a warning. */
  clipShown: 0.001,

  of(pixels: Pixels): Histogram {
    const { data, width, height, offsets = [0, 1, 2] } = pixels;
    const red = new Uint32Array(bins);
    const green = new Uint32Array(bins);
    const blue = new Uint32Array(bins);
    let highlights = 0;
    let shadows = 0;
    classifyAll(pixels, (at, pixel) => {
      red[data[at + offsets[0]]! >> 2]!++;
      green[data[at + offsets[1]]! >> 2]!++;
      blue[data[at + offsets[2]]! >> 2]!++;
      if (pixel === 'highlight') highlights++;
      else if (pixel === 'shadow') shadows++;
    });
    const count = Math.max(1, width * height);
    const inner = [red, green, blue].map((levels) => Math.max(...levels.subarray(1, bins - 1)));
    return { red, green, blue, highlights: highlights / count, shadows: shadows / count, peak: Math.max(1, ...inner) };
  },

  /** "12%", "0.4%", "<0.1%", as RawBoy writes the clipped shares. */
  percent(share: number): string {
    if (share >= 0.1) return `${Math.round(share * 100)}%`;
    if (share > 0 && share < 0.001) return '<0.1%';
    return `${(Math.round(share * 1000) / 10).toFixed(1)}%`;
  },
};

export type ClipPixel = 'highlight' | 'shadow' | 'none';

/**
 * RawBoy's clipping warning (its develop shader's `clipWarning`): a pixel with a channel at 255 shows red, one with every
 * channel at 1 or below blue: the pixels the histogram counts.
 */
export const ClipWarning = {
  /** The highlight warning colour, 8-bit RGB. */
  highlightColour: [255, 0, 0] as const,
  /** The shadow warning colour, 8-bit RGB (0, 0.35, 1). */
  shadowColour: [0, 89, 255] as const,

  classify(r: number, g: number, b: number): ClipPixel {
    const max = Math.max(r, g, b);
    if (max >= 255) return 'highlight';
    return max <= 1 ? 'shadow' : 'none';
  },

  /**
   * RGBA pixels of the same width and height, without gaps, with the warning colours where [pixels] clip and
   * transparency elsewhere; null when nothing clips.
   */
  overlay(pixels: Pixels): Uint8ClampedArray<ArrayBuffer> | null {
    let out: Uint8ClampedArray<ArrayBuffer> | null = null;
    classifyAll(pixels, (_, pixel, index) => {
      if (pixel === 'none') return;
      out ??= new Uint8ClampedArray(pixels.width * pixels.height * 4);
      const [r, g, b] = pixel === 'highlight' ? ClipWarning.highlightColour : ClipWarning.shadowColour;
      out[index * 4] = r;
      out[index * 4 + 1] = g;
      out[index * 4 + 2] = b;
      out[index * 4 + 3] = 255;
    });
    return out;
  },
};
