import { clamp } from './Geometry.ts';

const minSeconds = 1;
const maxSeconds = 30;
const defaultSeconds = 4;

/** The order and timing of a slideshow. */
export const SlideshowOrder = {
  minSeconds,
  maxSeconds,
  defaultSeconds,

  /**
   * A stored or chosen interval, held between [minSeconds] and [maxSeconds]; values below [minSeconds] (such as an unset
   * 0) fall back to [defaultSeconds], and so do values that aren't finite.
   */
  clampedSeconds: (value: number): number =>
    Number.isFinite(value) && value >= minSeconds ? Math.min(Math.round(value), maxSeconds) : defaultSeconds,

  /**
   * Indices into a list of [count] photos, starting from [start]. In order: from [start] to the end. Random: [start]
   * first so the photo on screen stays where the show begins, then every other photo once in a random order. [using]
   * gives numbers from 0 up to 1, as `Math.random` does.
   */
  sequence(show: { count: number; start: number; random: boolean; using?: () => number }): number[] {
    const { count, start, random, using = Math.random } = show;
    if (count <= 0) return [];
    const first = clamp(start, 0, count - 1);
    if (!random) return Array.from({ length: count - first }, (_, i) => first + i);
    const rest = Array.from({ length: count - 1 }, (_, i) => (i < first ? i : i + 1));
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(using() * (i + 1));
      [rest[i], rest[j]] = [rest[j]!, rest[i]!];
    }
    return [first, ...rest];
  },
};
