import type { FileHost, SettingsStore } from '../../host/index.ts';
import {
  CaptureDate, FileSource, FlagFilter, PhotoGroups, PhotoOrder, PhotoSort, RecentFolders, type Selection,
} from '../../kit/index.ts';
import { Observable } from '../Observable.ts';
import { Keys, setting } from '../settings.ts';
import type { CullingStore } from '../culling/CullingStore.ts';
import { FolderScanner, type BrowsePhoto } from './FolderScanner.ts';

export type BrowserViewMode = 'grid' | 'list';

/** One tile of the grid: the parent folder, a subfolder (both only when folders are shown), or a photo. */
export type GridEntry =
  | { readonly kind: 'parent' | 'folder'; readonly id: string; readonly path: string }
  | { readonly kind: 'photo'; readonly id: string; readonly path: string; readonly photo: BrowsePhoto };

const PARENT = '..';
export const folderId = (path: string) => `folder:${path}`;

/** Which keys are held during a click or a drag. */
export interface Modifiers {
  /** Ctrl; ⌘ on a Mac. */
  toggle: boolean;
  shift: boolean;
}

/** Widths set by dragging, and the thumbnails' size, with what they are until then. */
const SIZES = {
  sidebarWidth: 248, previewWidth: 360, dateColumn: 130, kindColumn: 84, sizeColumn: 76, thumbnailSize: 168,
} as const;
export type SizeName = keyof typeof SIZES;

const DATES_AT_ONCE = 8;

/** The browser's state: the folder, its photos in order, the filter, the selection. The Mac's `BrowserModel`. */
export class BrowserModel extends Observable {
  folder: string | null = null;
  photos: readonly BrowsePhoto[] = [];
  /** The folder's subfolders, by name. */
  subfolders: readonly string[] = [];
  /** The photos matching the filter, in order: what the viewer steps through. */
  visible: readonly BrowsePhoto[] = [];
  /** What the grid shows: folders (when shown), then the visible photos. */
  items: readonly GridEntry[] = [];
  loadError: string | null = null;
  /** The folder that is being listed, while that takes (a network share, a sleeping disk). */
  opening: string | null = null;
  isReadingDates = false;

  selection: ReadonlySet<string> = new Set();
  /** Where Shift-click ranges and arrow keys start. */
  anchor: string | null = null;
  /** Raised to scroll to [anchor]. */
  scrollRequest = 0;
  /** Raised when folders may have come or gone: the sidebar's trees read their rows again. */
  treeChange = 0;

  /** A folder was opened (the app watches it). */
  onLoad?: (folder: string) => void;
  /** [visible] has other photos now, or another order. */
  onPhotos?: () => void;

  private generation = 0;
  private filterText = '';
  private flags: FlagFilter = 'all';
  private stars = 0;
  /** Where each of [items] is. */
  private places = new Map<string, number>();

  constructor(
    private readonly host: FileHost, private readonly settings: SettingsStore, readonly culling: CullingStore,
  ) {
    super();
  }

  // Choices, all remembered but the filters

  get sort(): PhotoSort {
    const sort = this.settings.string(Keys.sort) as PhotoSort;
    return PhotoSort.allCases.includes(sort) ? sort : 'date';
  }
  set sort(value) {
    this.remember(Keys.sort, value);
    this.reorder();
  }

  /** Subfolders (and the parent) as tiles before the photos. */
  get showFolders(): boolean {
    return this.settings.bool(Keys.showFolders);
  }
  set showFolders(value) {
    this.remember(Keys.showFolders, value);
    this.reorder();
  }

  get viewMode(): BrowserViewMode {
    return this.settings.string(Keys.viewMode) === 'list' ? 'list' : 'grid';
  }
  set viewMode(value) {
    this.remember(Keys.viewMode, value);
  }

  /** A pane on the right with the selected photo, large. */
  get showPreview(): boolean {
    return this.settings.bool(Keys.showPreview);
  }
  set showPreview(value) {
    this.remember(Keys.showPreview, value);
  }

  size(name: SizeName): number {
    return setting<number>(this.settings, Keys[name], SIZES[name]);
  }
  setSize(name: SizeName, value: number): void {
    this.remember(Keys[name], value);
  }

  /** What the names have to contain. */
  get filter(): string {
    return this.filterText;
  }
  set filter(value) {
    this.filterText = value;
    this.reorder();
  }

  get flagFilter(): FlagFilter {
    return this.flags;
  }
  /** At least this many stars. */
  get minStars(): number {
    return this.stars;
  }
  setRatingFilter(flags: FlagFilter, minStars: number): void {
    this.flags = flags;
    this.stars = minStars;
    this.reorder();
  }
  get isRatingFiltered(): boolean {
    return this.flags !== 'all' || this.stars > 0;
  }

  // Opening folders

  /** The folder the last session left, if it is still there. */
  async lastFolder(): Promise<string | null> {
    const folder = this.settings.string(Keys.lastFolder);
    if (folder === undefined) return null;
    const stat = await this.host.stat(folder).catch(() => null);
    return stat?.kind === 'folder' ? folder : null;
  }

  /**
   * Shows [folder]: its photos in name order at first, again once their dates are read. [select] is a file name to select and
   * scroll to, [selectId] a grid entry's id.
   */
  async load(folder: string, { select, selectId }: { select?: string; selectId?: string } = {}): Promise<void> {
    if (!(await this.show(folder))) return;
    const stem = select === undefined ? null : PhotoGroups.stem(select).toLowerCase();
    const named = stem === null ? undefined : this.visible.find((p) => p.group.stem.toLowerCase() === stem)?.id;
    const selected = selectId !== undefined && this.places.has(selectId) ? selectId : named;
    this.selection = new Set(selected === undefined ? [] : [selected]);
    this.anchor = selected ?? this.visible[0]?.id ?? this.items[0]?.id ?? null;
    this.scrollRequest++;
    this.settings.set(Keys.lastFolder, folder);
    this.remember(Keys.recent, RecentFolders.remembering(folder, this.recent, this.host.paths.same));
    this.onLoad?.(folder);
  }

  /** Reads the folder again, keeping the selection: what is left of it, else the next photo. */
  async reload(): Promise<void> {
    if (this.folder === null) return;
    await this.show(this.folder, true);
  }

  /** Lists [folder] and shows it; false when another folder was asked for meanwhile. */
  private async show(folder: string, keepSelection = false): Promise<boolean> {
    const generation = ++this.generation;
    const isReload = this.folder !== null && this.host.paths.same(folder, this.folder);
    if (!isReload) this.opening = folder;
    this.changed();
    let error: string | null = null;
    const scanned = await FolderScanner.scan(this.host, folder).catch((e: unknown) => {
      error = `Can't read ${this.host.paths.name(folder)}: ${e instanceof Error ? e.message : String(e)}`;
      return { photos: [], subfolders: [] };
    });
    if (generation !== this.generation) return false;
    const apply = () => {
      const known = isReload ? new Map(this.photos.map((p) => [p.id, p])) : new Map<string, BrowsePhoto>();
      this.photos = scanned.photos.map((photo) => {
        const old = known.get(photo.id);
        return old && old.modified === photo.modified && old.size === photo.size ? { ...photo, date: old.date } : photo;
      });
      this.folder = folder;
      this.opening = null;
      this.loadError = error;
      this.subfolders = scanned.subfolders;
      this.reorder();
    };
    if (keepSelection) this.keepingSelection(apply);
    else apply();
    void this.culling.load(folder, this.photos);
    void this.readDates(generation);
    return true;
  }

  /** Runs [change], then selects what is left of the selection, else the photo after it. */
  private keepingSelection(change: () => void): void {
    const ids = () => ({
      photos: this.visible.map((p) => p.id), items: this.items.filter((e) => e.kind !== 'parent').map((e) => e.id),
    });
    const before = ids();
    const { selection, anchor } = this;
    change();
    const after = ids();
    this.setSelection(PhotoOrder.selectionAfterRemoval({
      previousPhotos: before.photos, remainingPhotos: after.photos, previousItems: before.items, remainingItems: after.items,
      selection, anchor,
    }));
    if (this.anchor !== anchor) this.scrollRequest++;
  }

  private setSelection({ selection, anchor }: Selection): void {
    this.selection = selection;
    this.anchor = anchor;
    this.changed();
  }

  /** Sidecars were read: a rating filter may show other photos now. */
  ratingsChanged(): void {
    if (this.isRatingFiltered) this.keepingSelection(() => this.reorder());
  }

  refreshTree(): void {
    this.treeChange++;
    this.changed();
  }

  /**
   * Capture dates, read in the background from the files' headers, then one reorder. Online-only files get their file's date:
   * reading them would download them.
   */
  private async readDates(generation: number): Promise<void> {
    const waiting = this.photos.filter((p) => p.date === null);
    this.isReadingDates = waiting.length > 0;
    this.changed();
    if (waiting.length === 0) return;
    const dates = new Map<string, string | null>();
    const next = async () => {
      for (let photo = waiting.shift(); photo && generation === this.generation; photo = waiting.shift()) {
        dates.set(photo.id, (await this.captureDate(photo)) ?? PhotoOrder.fileDate(photo.modified));
      }
    };
    await Promise.all(Array.from({ length: DATES_AT_ONCE }, next));
    if (generation !== this.generation) return;
    const atFirst = this.selection.size === 0 && this.anchor === (this.visible[0]?.id ?? null);
    this.photos = this.photos.map((p) => (p.date === null ? { ...p, date: dates.get(p.id) ?? null } : p));
    this.isReadingDates = false;
    this.reorder();
    if (atFirst) this.anchor = this.visible[0]?.id ?? this.items[0]?.id ?? null;
  }

  private async captureDate({ path, type, size, onlineOnly }: BrowsePhoto): Promise<string | null> {
    if (onlineOnly || size === null || type === 'video') return null;
    try {
      return await CaptureDate.find(new FileSource(size, (at, length) => this.host.readRange(path, at, length)));
    } catch {
      return null; // damaged, or open elsewhere
    }
  }

  private reorder(): void {
    const needle = this.filterText.trim().toLowerCase();
    const matches = (name: string) => name.toLowerCase().includes(needle);
    const { sort, host } = this;
    this.visible = this.photos
      .filter((p) => matches(p.id) && FlagFilter.passes(this.flags, this.culling.rating(p.id), this.stars))
      .map((photo) => ({ photo, date: photo.date, name: photo.id }))
      .sort((a, b) => PhotoOrder.compare(sort, a, b))
      .map(({ photo }) => photo);
    const items: GridEntry[] = [];
    if (this.showFolders && this.folder !== null) {
      const parent = host.paths.parent(this.folder);
      if (parent !== null) items.push({ kind: 'parent', id: PARENT, path: parent });
      for (const path of this.subfolders) if (matches(host.paths.name(path))) items.push({ kind: 'folder', id: folderId(path), path });
    }
    for (const photo of this.visible) items.push({ kind: 'photo', id: photo.id, path: photo.path, photo });
    this.items = items;
    this.places = new Map(items.map((entry, i) => [entry.id, i]));
    this.changed();
    this.onPhotos?.();
  }

  // Folders

  /** Up to the parent folder, with the folder just left selected. */
  async goUp(): Promise<void> {
    const { folder } = this;
    const parent = folder === null ? null : this.host.paths.parent(folder);
    if (folder !== null && parent !== null) await this.load(parent, { selectId: folderId(folder) });
  }

  /** Opens a folder's tile; false for a photo (the viewer opens those). */
  activate(id: string): boolean {
    const entry = this.items[this.places.get(id) ?? -1];
    if (!entry || entry.kind === 'photo') return false;
    void (entry.kind === 'parent' ? this.goUp() : this.load(entry.path));
    return true;
  }

  private get recent(): string[] {
    return this.settings.strings(Keys.recent) ?? [];
  }
  private get pinned(): string[] {
    return this.settings.strings(Keys.pinnedRecent) ?? [];
  }
  get favourites(): string[] {
    return this.settings.strings(Keys.favourites) ?? [];
  }

  /** The Recent list as the sidebar shows it: pinned folders, then the latest others. */
  get recentListed(): string[] {
    return RecentFolders.listed(this.recent, this.pinned, this.host.paths.same);
  }
  isPinnedRecent(folder: string): boolean {
    return this.pinned.some((p) => this.host.paths.same(p, folder));
  }
  togglePinnedRecent(folder: string): void {
    this.remember(Keys.pinnedRecent, RecentFolders.toggling(folder, this.pinned, this.host.paths.same));
  }

  isFavourite(folder: string): boolean {
    return this.favourites.some((f) => this.host.paths.same(f, folder));
  }
  toggleFavourite(folder: string): void {
    this.remember(Keys.favourites, RecentFolders.toggling(folder, this.favourites, this.host.paths.same));
  }

  /** A folder has another path now: the lists it is in follow. */
  folderMoved(from: string, to: string): void {
    for (const key of [Keys.favourites, Keys.recent, Keys.pinnedRecent]) {
      const listed = this.settings.strings(key) ?? [];
      if (listed.some((path) => this.host.paths.same(path, from))) {
        this.remember(key, listed.map((path) => (this.host.paths.same(path, from) ? to : path)));
      }
    }
  }

  private remember(key: string, value: string | number | boolean | string[]): void {
    this.settings.set(key, value);
    this.changed();
  }

  // Selection

  click(id: string, { toggle, shift }: Modifiers): void {
    const to = this.places.get(id);
    const from = this.anchor === null ? undefined : this.places.get(this.anchor);
    if (shift && from !== undefined && to !== undefined) {
      const range = this.items.slice(Math.min(from, to), Math.max(from, to) + 1).map((e) => e.id);
      this.setSelection({ selection: new Set([...this.selection, ...range]), anchor: this.anchor });
    } else if (toggle) {
      const selection = new Set(this.selection);
      if (!selection.delete(id)) selection.add(id);
      this.setSelection({ selection, anchor: id });
    } else {
      this.setSelection({ selection: new Set([id]), anchor: id });
    }
  }

  /** Every folder and photo shown, never the "Up a folder" tile. */
  selectAll(): void {
    this.setSelection({ selection: new Set(this.items.filter((e) => e.kind !== 'parent').map((e) => e.id)), anchor: this.anchor });
  }

  clearSelection(): void {
    this.setSelection({ selection: new Set(), anchor: this.anchor });
  }

  /** Right-click on [id]: an unselected item becomes the whole selection, a selected one keeps it, for the menu acts on all of it. */
  selectForContextMenu(id: string): void {
    if (!this.selection.has(id)) this.setSelection({ selection: new Set([id]), anchor: id });
  }

  /** The marquee's selection: what the rectangle touches alone, added to [base] (Shift), or toggled in it (Ctrl). */
  marqueeSelect(base: ReadonlySet<string>, touched: readonly string[], { toggle, shift }: Modifiers): void {
    const hits = touched.filter((id) => id !== PARENT && this.places.has(id));
    const selection = new Set(toggle || shift ? base : []);
    for (const id of hits) {
      if (toggle && !shift && base.has(id)) selection.delete(id);
      else selection.add(id);
    }
    const first = hits.reduce<string | null>((a, b) => (a !== null && this.places.get(a)! < this.places.get(b)! ? a : b), null);
    this.setSelection({ selection, anchor: first ?? this.anchor });
  }

  /** Selects those of [ids] that are shown, and scrolls to the first; without any, everything stays as it is. */
  selectAmong(ids: readonly string[]): void {
    const shown = ids.filter((id) => this.places.has(id));
    if (shown.length === 0) return;
    this.scrollRequest++;
    this.setSelection({ selection: new Set(shown), anchor: shown[0] });
  }

  /** Moves the selection by [step] places: ±1 along a row, ±columns between rows. */
  move(step: number): void {
    if (this.items.length === 0) return;
    const at = this.anchorIndex;
    this.select(this.items[at === null ? 0 : Math.min(Math.max(at + step, 0), this.items.length - 1)].id);
  }

  /** Selects only [id] and scrolls to it. */
  select(id: string): void {
    this.scrollRequest++;
    this.setSelection({ selection: new Set([id]), anchor: id });
  }

  get anchorIndex(): number | null {
    return this.anchor === null ? null : (this.places.get(this.anchor) ?? null);
  }

  /** The photo at the anchor. */
  get current(): BrowsePhoto | null {
    const entry = this.items[this.anchorIndex ?? -1];
    return entry?.kind === 'photo' ? entry.photo : null;
  }

  /** The photos a key or a menu acts on: the selected ones in the grid's order, else the one at the anchor. */
  get targets(): BrowsePhoto[] {
    const selected = this.visible.filter((p) => this.selection.has(p.id));
    return selected.length > 0 || !this.current ? selected : [this.current];
  }

  /** How many shown photos and folders are selected, and the photos' size in bytes. */
  get selectionCounts(): { files: number; folders: number; bytes: number | null } {
    const selected = this.items.filter((e) => this.selection.has(e.id));
    const photos = selected.flatMap((e) => (e.kind === 'photo' ? [e.photo] : []));
    const sizes = photos.flatMap((p) => p.size ?? []);
    return {
      files: photos.length, folders: selected.filter((e) => e.kind === 'folder').length,
      bytes: sizes.length > 0 ? sizes.reduce((a, b) => a + b) : null,
    };
  }
}
