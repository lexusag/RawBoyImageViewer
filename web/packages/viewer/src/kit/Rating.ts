/** Pick or reject: RawBoy Browser's flags. */
export type Flag = 'pick' | 'reject';

/** A photo's stars (0 to 5) and flag, as RawBoy Browser keeps them. */
export interface Rating {
  readonly stars: number;
  readonly flag: Flag | null;
}

export const Rating = {
  none: { stars: 0, flag: null } as Rating,

  isRated: (rating: Rating) => rating.stars > 0 || rating.flag !== null,

  /**
   * [ratings] after [stars] is given to them all: a number every one of them already has clears the stars (as the same
   * number again does on one photo), and stars take a reject out of the rejects, as in Lightroom.
   */
  withStars(ratings: readonly Rating[], stars: number): Rating[] {
    const clear = ratings.every((r) => r.stars === stars);
    return ratings.map((r) => ({ stars: clear ? 0 : stars, flag: r.flag === 'reject' ? null : r.flag }));
  },

  /** [ratings] after [flag] is toggled on them all: set on each, or cleared when every one already has it. */
  withFlag(ratings: readonly Rating[], flag: Flag): Rating[] {
    const clear = ratings.every((r) => r.flag === flag);
    return ratings.map((r) => ({ stars: r.stars, flag: clear ? null : flag }));
  },
};

/** Which photos the grid shows, by flag (RawBoy Browser's `Filter`), with at least some stars. */
export type FlagFilter = 'all' | 'picks' | 'unflagged' | 'rejects';

const holds: Record<FlagFilter, (flag: Flag | null) => boolean> = {
  all: () => true,
  picks: (flag) => flag === 'pick',
  unflagged: (flag) => flag === null,
  rejects: (flag) => flag === 'reject',
};

export const FlagFilter = {
  allCases: ['all', 'picks', 'unflagged', 'rejects'] as readonly FlagFilter[],

  passes: (filter: FlagFilter, rating: Rating, minStars: number) => holds[filter](rating.flag) && rating.stars >= minStars,

  /**
   * How many of [ratings] each filter's flag state holds, whatever filter or star minimum is on: the counts shown on
   * the segments.
   */
  counts(ratings: readonly Rating[]): Record<FlagFilter, number> {
    const count = (filter: FlagFilter) => ratings.filter((r) => holds[filter](r.flag)).length;
    return { all: ratings.length, picks: count('picks'), unflagged: count('unflagged'), rejects: count('rejects') };
  },
};
