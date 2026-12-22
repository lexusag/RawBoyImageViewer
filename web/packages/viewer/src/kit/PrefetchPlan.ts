/** Which neighbours of the current photo to load ahead, nearest first. */
export const PrefetchPlan = {
  /** Indices to load once [current] shows: [ahead] photos in the browsing direction, then [behind] the other way. */
  order(photo: { current: number; count: number; forward: boolean; ahead?: number; behind?: number }): number[] {
    const { current, count, forward, ahead = 3, behind = 1 } = photo;
    const step = forward ? 1 : -1;
    const next = Array.from({ length: ahead }, (_, i) => current + (i + 1) * step);
    const previous = Array.from({ length: behind }, (_, i) => current - (i + 1) * step);
    return [...next, ...previous].filter((i) => i >= 0 && i < count);
  },
};
