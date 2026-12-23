import { HostError, type FileHost } from '../../host/index.ts';
import { embeddedPreview } from '../../imaging/index.ts';
import {
  CropMath, CropRect, EmbeddedPreviews, FileSource, Orientation, Rating, SelectionSummary, type DevelopGeometry, type Flag,
} from '../../kit/index.ts';
import { BIN_FOLDER, type BrowsePhoto } from '../browser/FolderScanner.ts';
import { eachOf } from '../eachOf.ts';
import { Observable } from '../Observable.ts';
import { FileMoves, type MovedPhoto, type MoveResult, type PhotoFiles, type RefusedPhoto } from './FileMoves.ts';
import { NO_FACTS, SidecarFiles, type SidecarFacts } from './SidecarFiles.ts';

/** A change is written this long after it, so going through the stars writes once. */
const WRITE_DELAY = 400;
/** How long (ms) finished writes wait to be told of together. */
const TELL_DELAY = 100;
/** The watcher's word about a file written or moved here arrives within this. */
const OWN_FOR = 2000;
const MOST_UNDO = 200;

type Turned = { readonly id: string } & Pick<SidecarFacts, 'orientation' | 'crop'>;

type Undo =
  | { readonly kind: 'ratings'; readonly before: readonly { id: string; rating: Rating }[] }
  | { readonly kind: 'turns'; readonly before: readonly Turned[] }
  | { readonly kind: 'moves'; readonly photos: readonly MovedPhoto[]; readonly what: string }
  | { readonly kind: 'files'; readonly undo: NonNullable<FileStep['undo']> };

/** Says which names in the open folder are about to change, so that the watcher's word about them is no news. */
export type NoteOwn = (names: readonly string[]) => void;

/** What was done with files other than moving photos away, and how to undo that; undoing gives what to say then. */
export interface FileStep {
  readonly message: string;
  readonly undo?: (note: NoteOwn) => Promise<string>;
}

/** Which of a photo's facts still have to be written. */
interface Unwritten {
  rating?: true;
  turn?: true;
}

/** A photo's own orientation; a guess where asking would have downloaded the file. */
interface OwnOrientation {
  readonly value: number;
  readonly isGuess: boolean;
}

const { counted } = SelectionSummary;
const photos = (n: number) => counted(n, 'photo');
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Stars, picks, rejects, turns and crops of the open folder, kept in XMP sidecars as RawBoy Browser keeps them: read when the folder
 * opens, written 0.4 s after each change (one write at a time, each reading the file afresh), undoable together with moves to
 * the bin and the Recycle Bin.
 */
export class CullingStore extends Observable {
  /** Ratings, turns or crops are other ones now. */
  onFacts?: () => void;
  /** Files were moved: the folder has to be read again. */
  onFilesMoved?: () => Promise<void>;
  /** A short note on what just happened ("Moved 3 rejects to _bin"), for the browser to show. */
  message: string | null = null;
  /** How many photos are in the folder's `_bin`. */
  binCount = 0;

  private folder: string | null = null;
  private photos = new Map<string, BrowsePhoto>();
  private facts = new Map<string, SidecarFacts>();
  /** The sidecars each photo has, including ones written since the folder was listed. */
  private sidecars = new Map<string, readonly string[]>();
  private owns = new Map<string, { modified: number | null; own: Promise<OwnOrientation> }>();
  private undoStack: Undo[] = [];
  /** Changes not on disk yet: waiting for their time, or refused the last time. */
  private unwritten = new Map<string, Unwritten>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private inFlight = new Map<string, number>();
  /** Another one for each folder opened: what belongs to an earlier one stays out of this. */
  private visit = 0;
  /** Counts reads, changes and writes; what a photo's facts are from. An older read says what was, and isn't taken. */
  private clock = 0;
  private newest = new Map<string, number>();
  private generation = 0;
  /** The last write: each waits for the one before. */
  private writes: Promise<void> = Promise.resolve();
  private toldOfWrites: ReturnType<typeof setTimeout> | null = null;
  /** The last thing that moves files, the same way. */
  private moving: Promise<unknown> = Promise.resolve();
  /** New sidecars made here, by path in lower case. */
  private made = new Set<string>();
  /** Files written or moved here, by path in lower case, and until when the watcher's word about them is no news. */
  private ownUntil = new Map<string, number>();

  constructor(private readonly host: FileHost) {
    super();
  }

  // What is known

  rating(id: string): Rating {
    return this.of(id).rating;
  }

  /** The orientation a sidecar sets for the photo, or undefined: the file's own applies. */
  orientation(id: string): number | undefined {
    return this.of(id).orientation;
  }

  /** The crop as shown: inside the photo. */
  crop(id: string): CropRect | undefined {
    const { crop } = this.of(id);
    const shown = crop && CropRect.insideFrame(crop);
    return shown && !CropRect.isFull(shown) ? shown : undefined;
  }

  /** RawBoy straightened the photo, so it is cropped there. */
  isStraightened(id: string): boolean {
    return this.of(id).isStraightened === true;
  }

  sidecarsOf(id: string): readonly string[] {
    return this.sidecars.get(id) ?? [];
  }

  has(id: string): boolean {
    return this.sidecarsOf(id).length > 0;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** How many photos have changes that are only here. */
  get unsaved(): number {
    return this.unwritten.size;
  }

  private of(id: string): SidecarFacts {
    return this.facts.get(id) ?? NO_FACTS;
  }

  // Reading

  /**
   * Takes over [folder] with its [photos] and reads their sidecars. What was known about the same folder stays until then;
   * undo doesn't reach into another one.
   */
  async load(folder: string, photos: readonly BrowsePhoto[]): Promise<void> {
    const isSame = this.folder !== null && this.host.paths.same(folder, this.folder);
    if (!isSame) {
      this.flushWrites();
      // What couldn't be saved is given up with its folder; its message said so.
      this.unwritten.clear();
      this.inFlight.clear();
      this.visit++;
      this.facts.clear();
      this.sidecars.clear();
      this.owns.clear();
      this.newest.clear();
      this.undoStack = [];
      this.message = null;
      this.binCount = 0;
    }
    this.folder = folder;
    this.generation++;
    this.photos = new Map(photos.map((p) => [p.id, p]));
    this.findSidecars();
    this.facts = new Map([...this.facts].filter(([id]) => this.photos.has(id)));
    this.changed();
    // The folder may be the one left a moment ago, with writes still under way.
    const { generation } = this;
    const written = isSame ? Promise.resolve() : this.writes.then(() => generation === this.generation && this.findSidecars());
    await Promise.all([written.then(() => this.read(photos)), this.countBin()]);
  }

  /** Each photo's sidecars as listed, and those made while the folder was being listed, which may be missing there. */
  private findSidecars(): void {
    this.sidecars = new Map([...this.photos.values()].map(({ id, group }) => {
      const name = `${group.stem}.xmp`;
      const isMissing = group.sidecars.length === 0 && this.made.has(this.keyOf(this.folder!, name)) && this.isOwnChange(name);
      return [id, isMissing ? [name] : group.sidecars];
    }));
  }

  /** Reads the sidecars named [names] again, after another app wrote them. */
  async refresh(names: ReadonlySet<string>): Promise<void> {
    await this.read([...this.photos.values()].filter(({ id }) => this.sidecarsOf(id).some((s) => names.has(s))));
  }

  private async read(photos: readonly BrowsePhoto[]): Promise<void> {
    const { folder, generation } = this;
    if (folder === null) return;
    const started = ++this.clock;
    const read = new Map<string, SidecarFacts>();
    await eachOf(photos, async (photo) => {
      const names = this.sidecarsOf(photo.id);
      read.set(photo.id, await SidecarFiles.read(this.host, folder, names, async () => (await this.own(photo)).value));
    });
    if (generation !== this.generation) return;
    for (const [id, facts] of read) {
      // Changed here meanwhile: what is on its way to the file wins over what the file said before.
      if (this.isBusy(id) || (this.newest.get(id) ?? 0) > started) continue;
      this.newest.set(id, started);
      this.facts.set(id, facts);
    }
    this.changed();
    this.onFacts?.();
  }

  private isBusy(id: string): boolean {
    return this.unwritten.has(id) || this.inFlight.has(id);
  }

  /** The same for a photo that is about to be turned or cropped: a guess is replaced by asking the file. */
  private async readableOwn(photo: BrowsePhoto): Promise<OwnOrientation & { readonly guessed: number }> {
    const guess = await this.own(photo);
    const own = guess.isGuess ? await this.readOwn(photo) : guess;
    if (guess.isGuess && !own.isGuess) this.owns.set(photo.id, { modified: photo.modified, own: Promise.resolve(own) });
    return { ...own, guessed: guess.value };
  }

  /** [photo]'s own orientation, kept while the file stays the same. */
  private own(photo: BrowsePhoto): Promise<OwnOrientation> {
    const known = this.owns.get(photo.id);
    if (known && known.modified === photo.modified) return known.own;
    const own = photo.onlineOnly ? Promise.resolve({ value: 1, isGuess: true }) : this.readOwn(photo);
    this.owns.set(photo.id, { modified: photo.modified, own });
    return own;
  }

  private async readOwn({ path, type, size }: BrowsePhoto): Promise<OwnOrientation> {
    if (type === 'video') return { value: 1, isGuess: false };
    try {
      const value = type === 'raw'
        ? (await embeddedPreview(this.host, path, size))?.orientation
        : await EmbeddedPreviews.jpegOrientation(new FileSource(size ?? 0, (at, length) => this.host.readRange(path, at, length)));
      return { value: value || 1, isGuess: false };
    } catch {
      return { value: 1, isGuess: true }; // open elsewhere: asked again when it matters
    }
  }

  /** The app's own writes and moves come back from the folder's watcher too. */
  isOwnChange(name: string): boolean {
    return this.folder !== null && (this.ownUntil.get(this.keyOf(this.folder, name)) ?? 0) > Date.now();
  }

  private keyOf(folder: string, name: string): string {
    return this.host.paths.join(folder, name).toLowerCase();
  }

  private noteOwn(folder: string, names: readonly string[]): void {
    const now = Date.now();
    // The oldest are first.
    for (const [name, until] of this.ownUntil) {
      if (until > now) break;
      this.ownUntil.delete(name);
    }
    for (const name of names) {
      const key = this.keyOf(folder, name);
      this.ownUntil.delete(key);
      this.ownUntil.set(key, now + OWN_FOR);
    }
  }

  // Rating: each takes one photo or several (the grid's selection); several are rated together and undone in one step.

  setStars(ids: readonly string[], stars: number): void {
    this.rate(ids, Rating.withStars(ids.map((id) => this.rating(id)), stars));
  }

  /** Sets [flag], or clears it when the photos already have it. */
  toggleFlag(ids: readonly string[], flag: Flag): void {
    this.rate(ids, Rating.withFlag(ids.map((id) => this.rating(id)), flag));
  }

  clearFlag(ids: readonly string[]): void {
    this.rate(ids, ids.map((id) => ({ stars: this.rating(id).stars, flag: null })));
  }

  private rate(ids: readonly string[], ratings: readonly Rating[], { undoable = true } = {}): void {
    const isOther = (id: string, { stars, flag }: Rating) => this.rating(id).stars !== stars || this.rating(id).flag !== flag;
    const changes = ids.map((id, i) => ({ id, rating: ratings[i] })).filter(({ id, rating }) => this.photos.has(id) && isOther(id, rating));
    if (changes.length === 0) return;
    if (undoable) this.push({ kind: 'ratings', before: changes.map(({ id }) => ({ id, rating: this.rating(id) })) });
    for (const { id, rating } of changes) this.change(id, { rating }, 'rating');
    this.changed();
    this.onFacts?.();
  }

  // Turning

  /** Turns the photos a quarter, without loss: the orientation goes into their sidecars, the files stay as they are. */
  async rotate(ids: readonly string[], clockwise: boolean): Promise<void> {
    const { visit } = this;
    const targets = ids.flatMap((id) => this.photos.get(id) ?? []).filter((p) => p.type !== 'video');
    const owns = new Map<string, OwnOrientation & { guessed: number }>();
    await eachOf(targets, async (photo) => void owns.set(photo.id, await this.readableOwn(photo)));
    if (visit !== this.visit) return;
    const before: Turned[] = [];
    let unread = 0;
    const turn = clockwise ? Orientation.clockwise : Orientation.anticlockwise;
    for (const { id } of targets.filter((p) => this.photos.has(p.id))) {
      const { value: own, isGuess, guessed } = owns.get(id)!;
      // Turned from a guess, the photo would lie on its side everywhere else.
      if (isGuess) {
        unread++;
        continue;
      }
      const { orientation, crop } = this.of(id);
      before.push({ id, orientation, crop });
      // RawBoy's turn was laid over the guess: over the real one now.
      const shown = orientation === undefined || guessed === own
        ? Orientation.fromExif(orientation ?? own)
        : Orientation.compose(Orientation.fromExif(own), Orientation.delta(guessed, orientation));
      const turned = {
        orientation: Orientation.exif(Orientation.compose(shown, turn)),
        // The crop turns with the picture, as in RawBoy.
        crop: crop && CropMath.rotate(crop, clockwise ? 1 : -1),
      };
      this.change(id, turned, 'turn');
    }
    if (unread > 0) this.message = `${photos(unread)} couldn’t be read to turn ${unread === 1 ? 'it' : 'them'}`;
    if (before.length > 0) this.push({ kind: 'turns', before });
    this.changed();
    this.onFacts?.();
  }

  /** The orientation the photo is shown in (EXIF 1 to 8), its file's own or a sidecar's; null when the file can't be read. */
  async orientationShown(id: string): Promise<number | null> {
    const photo = this.photos.get(id);
    if (!photo) return null;
    const { value, isGuess } = await this.readableOwn(photo);
    return isGuess ? null : (this.of(id).orientation ?? value);
  }

  /**
   * Keeps [crop] for the photo as the crop tool gives it, RawBoy's way, and [orientation] when the tool turned it: both are one
   * step to undo.
   */
  async setCrop(id: string, crop: CropRect, orientation?: number): Promise<void> {
    const { visit } = this;
    const shown = await this.orientationShown(id);
    if (visit !== this.visit || !this.photos.has(id)) return;
    if (shown === null) return this.say(`${id} couldn’t be read to crop it`);
    const before = this.of(id);
    const { quarterTurns } = Orientation.delta(shown, orientation ?? shown);
    const kept = CropMath.afterTool(crop, before.crop ?? CropRect.full, quarterTurns);
    const turns = orientation !== undefined && orientation !== shown;
    if (!turns && sameCrop(kept, before.crop ?? CropRect.full)) return;
    this.push({ kind: 'turns', before: [{ id, orientation: before.orientation, crop: before.crop }] });
    this.change(id, { crop: CropRect.isFull(kept) ? undefined : kept, ...(turns && { orientation }) }, 'turn');
    this.changed();
    this.onFacts?.();
  }

  // Undo

  /** Undoes the last rating, turn or move. Gives the photo to show, when it was about one. */
  async undo(): Promise<string | null> {
    const last = this.undoStack.pop();
    if (!last) return null;
    this.changed();
    if (last.kind === 'moves') {
      await this.queued((folder) => this.undoMoves(folder, last));
      return null;
    }
    if (last.kind === 'files') {
      await this.queued(async (folder) => {
        await this.finishWrites();
        await this.filesChanged(folder, await last.undo((names) => this.noteOwn(folder, names)).catch(reasonOf));
      });
      return null;
    }
    if (last.kind === 'ratings') {
      this.rate(last.before.map((b) => b.id), last.before.map((b) => b.rating), { undoable: false });
    } else {
      for (const { id, orientation, crop } of last.before) if (this.photos.has(id)) this.change(id, { orientation, crop }, 'turn');
      this.changed();
      this.onFacts?.();
    }
    return last.before.length === 1 ? last.before[0].id : null;
  }

  private async undoMoves(folder: string, { photos, what }: Undo & { kind: 'moves' }): Promise<void> {
    // They may come back under other names: the watcher's word about those is only one more look at the folder.
    this.noteMoves(folder, photos);
    const failed = await FileMoves.moveBack(this.host, folder, photos).catch(() => photos.flatMap((p) => p.moves).length);
    await this.moved(folder, photos, failed === 0 ? `${what} undone` : this.stayedAway(failed));
  }

  private push(undo: Undo): void {
    this.undoStack.push(undo);
    if (this.undoStack.length > MOST_UNDO) this.undoStack.shift();
  }

  // Writing

  private change(id: string, facts: Partial<SidecarFacts>, what: keyof Unwritten): void {
    this.facts.set(id, { ...this.of(id), ...facts });
    this.newest.set(id, ++this.clock);
    this.unwritten.set(id, { ...this.unwritten.get(id), [what]: true });
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => this.write(id), WRITE_DELAY));
  }

  /** Puts what is unwritten of a photo at the end of the queue, as it is now. */
  private write(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const { folder } = this;
    const photo = this.photos.get(id);
    const unwritten = this.unwritten.get(id);
    this.unwritten.delete(id);
    if (folder === null || !photo || !unwritten) return;
    const { rating, orientation } = this.of(id);
    const isNew = !this.has(id);
    const names = !isNew ? this.sidecarsOf(id) : [`${photo.group.stem}.xmp`];
    const geometry = unwritten.turn && this.geometry(id, photo);
    const { visit } = this;
    const isHere = () => this.visit === visit;
    this.inFlight.set(id, (this.inFlight.get(id) ?? 0) + 1);
    this.writes = this.writes.then(async () => {
      this.noteOwn(folder, names);
      try {
        const written = await SidecarFiles.write(this.host, folder, names, {
          rating: unwritten.rating && rating,
          turn: unwritten.turn && { orientation: orientation ?? null, geometry: (await geometry) ?? null },
        });
        if (isNew) for (const name of written) this.made.add(this.keyOf(folder, name));
        if (isHere() && !this.has(id) && written.length > 0) this.sidecars.set(id, written);
      } catch (e) {
        this.message = `Couldn’t save the rating of ${photo.id}: ${reasonOf(e)}`;
        if (isHere()) this.unwritten.set(id, { ...unwritten, ...this.unwritten.get(id) });
      }
      // Its word comes after the write, not after the wait for it.
      this.noteOwn(folder, names);
      if (!isHere()) return;
      this.newest.set(id, ++this.clock);
      const left = this.inFlight.get(id)! - 1;
      if (left > 0) this.inFlight.set(id, left);
      else this.inFlight.delete(id);
      this.wrote();
    });
  }

  /** After a write. Thousands can follow each other (a whole folder rated at once), and drawing takes longer than writing. */
  private wrote(): void {
    this.toldOfWrites ??= setTimeout(() => {
      this.toldOfWrites = null;
      this.changed();
    }, TELL_DELAY);
  }

  /** RawBoy's turn and crop for a photo, when they go into its sidecars: it is cropped, or already has RawBoy's edits. */
  private async geometry(id: string, photo: BrowsePhoto): Promise<DevelopGeometry | null> {
    const { orientation, crop, hasDevelop } = this.of(id);
    if (!hasDevelop && !crop) return null;
    const { value: own } = await this.own(photo);
    const { mirrored, quarterTurns } = Orientation.delta(own, orientation ?? own);
    return { rotation: quarterTurns, mirrored, crop: crop ?? CropRect.full, isStraightened: false };
  }

  /** Puts every waiting change into the queue now. */
  flushWrites(): void {
    for (const id of [...this.unwritten.keys()]) this.write(id);
  }

  /** Every change is on disk, or was refused: before files are moved, and before the app closes. */
  async finishWrites(): Promise<void> {
    this.flushWrites();
    await this.writes;
  }

  // The bin and the Recycle Bin

  /** Moves every reject among [among] with its companions and sidecars into the folder's `_bin`. */
  moveRejectsToBin(among: () => readonly BrowsePhoto[]): Promise<void> {
    return this.queued(async (folder) => {
      const rejects = among().filter((p) => this.rating(p.id).flag === 'reject');
      if (rejects.length === 0) {
        this.say('No rejects to move');
        return;
      }
      await this.move(folder, rejects, FileMoves.toBin, {
        what: `Move to ${BIN_FOLDER}`,
        done: (n) => `Moved ${SelectionSummary.counted(n, 'reject')} to ${BIN_FOLDER}`,
        some: (n) => `Moved ${n} to ${BIN_FOLDER}`,
      });
    });
  }

  /** Moves everything in the bin back into the folder. */
  restoreBin(): Promise<void> {
    return this.queued(async (folder) => {
      const { photos: found, rest } = await FileMoves.binContents(this.host, folder);
      const all = [...found, ...rest];
      if (all.length === 0) return;
      this.noteMoves(folder, all);
      const failed = await FileMoves.moveBack(this.host, folder, all);
      await this.moved(folder, all, failed === 0 ? `${photos(found.length)} back from ${BIN_FOLDER}` : this.stayedAway(failed));
    });
  }

  /**
   * Moves the photos with their companions and sidecars to the Recycle Bin, or into the folder's `_bin`, and gives the ones
   * that couldn't be moved. [folders] are subfolders' names. The caller has asked already, and tells of those.
   */
  async discard(ids: readonly string[], to: 'recycleBin' | 'bin', folders: readonly string[] = []): Promise<readonly RefusedPhoto[]> {
    let refused: readonly RefusedPhoto[] = [];
    const [how, name] = to === 'bin' ? [FileMoves.toBin, BIN_FOLDER] : [FileMoves.recycle, 'the Recycle Bin'];
    await this.queued(async (folder) => {
      const targets = ids.flatMap((id) => this.photos.get(id) ?? []);
      if (targets.length + folders.length === 0) return;
      const photosAmong = (n: number) => (folders.length === 0 ? photos(n) : counted(n, 'item'));
      refused = await this.move(folder, targets, how, {
        what: `Move to ${name}`,
        done: (n) => `Moved ${photosAmong(n)} to ${name}`,
        some: (n) => `Moved ${n} to ${name}`,
      }, folders);
    });
    return refused;
  }

  private async move(
    folder: string, targets: readonly BrowsePhoto[],
    how: (host: FileHost, folder: string, photos: readonly PhotoFiles[]) => Promise<MoveResult>,
    say: { what: string; done(n: number): string; some(n: number): string }, folders: readonly string[] = [],
  ): Promise<readonly RefusedPhoto[]> {
    await this.finishWrites();
    const files = [
      ...targets.map(({ id, group }) => ({ stem: group.stem, main: id, others: [...group.companions, ...this.sidecarsOf(id)] })),
      ...folders.map((name) => ({ stem: name, main: name, others: [] })),
    ];
    // Before and after: the watcher may tell of the first files while the last ones move.
    this.noteOwn(folder, [BIN_FOLDER, ...files.flatMap((f) => [f.main, ...f.others])]);
    const { moved, refused } = await how(this.host, folder, files)
      .catch((error: unknown): MoveResult => ({ moved: [], refused: files.map(({ main }) => ({ main, error })) }));
    if (moved.length > 0) this.push({ kind: 'moves', photos: moved, what: say.what });
    const count = refused.length;
    const message = count === 0 ? say.done(moved.length)
      : moved.length === 0 ? `${folders.length === 0 ? photos(count) : counted(count, 'item')} ${refusal(refused)}` : `${say.some(moved.length)}; ${count} ${refusal(refused)}`;
    await this.moved(folder, moved, message);
    return refused;
  }

  private async moved(folder: string, photos: readonly MovedPhoto[], message: string): Promise<void> {
    this.noteMoves(folder, photos);
    await this.filesChanged(folder, message);
  }

  /** Moves the photos' sidecars to the Recycle Bin: their ratings, turns, crops and RawBoy's edits. The photos stay. */
  async resetSidecars(ids: readonly string[]): Promise<void> {
    await this.queued(async (folder) => {
      await this.finishWrites();
      const files = ids.map((id) => ({ stem: this.photos.get(id)?.group.stem ?? id, names: this.sidecarsOf(id) }))
        .filter(({ names }) => names.length > 0)
        .map(({ stem, names: [main, ...others] }) => ({ stem, main, others }));
      if (files.length === 0) return;
      const names = files.flatMap((f) => [f.main, ...f.others]);
      this.noteOwn(folder, names);
      for (const name of names) this.made.delete(this.keyOf(folder, name));
      const { moved, refused } = await FileMoves.recycle(this.host, folder, files);
      if (moved.length > 0) this.push({ kind: 'moves', photos: moved, what: 'Reset sidecars' });
      const [done, not] = [`Reset the sidecars of ${photos(moved.length)}`, `sidecars ${refusal(refused)}`];
      await this.moved(folder, moved, refused.length === 0 ? done : moved.length === 0 ? `The ${not}` : `${done}; ${refused.length} ${not}`);
    });
  }

  /**
   * Runs [task], which changes files in the open folder: after everything unsaved is on disk and whatever else changes files,
   * and before the folder is read again.
   */
  changeFiles(task: (folder: string, note: NoteOwn) => Promise<FileStep>): Promise<void> {
    return this.queued(async (folder) => {
      await this.finishWrites();
      const { message, undo } = await task(folder, (names) => this.noteOwn(folder, names)).catch((e): FileStep => ({ message: reasonOf(e) }));
      if (undo && this.folder === folder) this.push({ kind: 'files', undo });
      await this.filesChanged(folder, message);
    });
  }

  private async filesChanged(folder: string, message: string): Promise<void> {
    if (this.folder !== folder) return;
    this.message = message;
    this.changed();
    await this.onFilesMoved?.();
  }

  private noteMoves(folder: string, photos: readonly MovedPhoto[]): void {
    this.noteOwn(folder, [BIN_FOLDER, ...photos.flatMap((p) => p.moves.map((move) => this.host.paths.name(move.from)))]);
  }

  private stayedAway(files: number): string {
    return `${SelectionSummary.counted(files, 'file')} couldn’t be moved back`;
  }

  /**
   * Runs [task] on the open folder once whatever moves files now is done, the folder read again and all; not at all when
   * another folder is open by then.
   */
  private queued(task: (folder: string) => Promise<void>): Promise<void> {
    const { folder, visit } = this;
    const run = this.moving.then(async () => {
      if (folder !== null && visit === this.visit) await task(folder);
    });
    this.moving = run.catch(() => {});
    return run;
  }

  private async countBin(): Promise<void> {
    const { folder, generation } = this;
    if (folder === null) return;
    const { photos } = await FileMoves.binContents(this.host, folder);
    if (generation !== this.generation || photos.length === this.binCount) return;
    this.binCount = photos.length;
    this.changed();
  }

  /** A note for the browser's bar. */
  say(message: string | null): void {
    this.message = message;
    this.changed();
  }
}

/** That they couldn't be moved, with the reason where there is something to do about it. */
function refusal(refused: readonly RefusedPhoto[]): string {
  const codes = new Set(refused.map(({ error }) => (error instanceof HostError ? error.code : null)));
  const why = codes.has('noRecycleBin') ? ': there is no Recycle Bin here, and deleting would be for good'
    : codes.has('busy') ? ': open in another program'
      : codes.has('denied') ? ': no permission' : '';
  return `couldn’t be moved${why}`;
}

const sameCrop = (a: CropRect, b: CropRect) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
