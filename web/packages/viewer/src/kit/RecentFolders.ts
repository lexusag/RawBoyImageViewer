/** Whether two paths name the same folder: the host's `paths.same` (Windows ignores case). */
export type SamePath = (a: string, b: string) => boolean;

/** How many unpinned recents are kept. */
const keep = 8;
/** How many unpinned recents are shown. */
const shown = 6;

/**
 * The sidebar's Recent list: pinned folders first (in the order they were pinned), then the latest others. Pinned
 * folders are kept apart from the recents, so the recents limit never drops them.
 */
export const RecentFolders = {
  keep,
  shown,

  /** [folder] first, the rest as they were, at most [keep]. */
  remembering: (folder: string, recent: readonly string[], same: SamePath): string[] =>
    [folder, ...recent.filter((r) => !same(r, folder))].slice(0, keep),

  /** [folder] pinned (added last) or unpinned. */
  toggling(folder: string, pinned: readonly string[], same: SamePath): string[] {
    const others = pinned.filter((p) => !same(p, folder));
    return others.length < pinned.length ? others : [...pinned, folder];
  },

  /** What the sidebar lists: every pinned folder, then up to [shown] recents that are not pinned. */
  listed(recent: readonly string[], pinned: readonly string[], same: SamePath): string[] {
    const others = recent.filter((r) => !pinned.some((p) => same(p, r)));
    return [...pinned, ...others.slice(0, shown)];
  },
};
