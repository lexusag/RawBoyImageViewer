import { PhotoOrder, SharedZoom, type ViewerCommand } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { Observable } from '../Observable.ts';
import type { Flash } from '../viewer/FlashPill.tsx';
import { isPicture } from '../viewer/ViewerSession.ts';
import { ComparePane } from './ComparePane.ts';

/**
 * Two to four photos side by side, zoomed and moved together.
 *
 * With two, one is chosen and the other challenges it: a click chooses, and the next photo of the folder takes the other place; ← and →
 * change the challenger. With more, clicks and ← → move the choice. Ratings, turns and the Recycle Bin are for the chosen one.
 */
export class CompareSession extends Observable {
  panes: readonly ComparePane[] = [];
  /** The chosen pane. */
  chosen = 0;
  flash: Flash = { id: 0, text: '' };
  /** Every pane's zoom, for the photos still to come. */
  shared = SharedZoom.fit;
  /** The photo to go back to in the browser. */
  onClose?: (id: string | null) => void;
  /** The browser's photos, where the challengers come from. */
  private photos: readonly BrowsePhoto[] = [];

  constructor(private readonly app: AppModel) {
    super();
  }

  get isOpen(): boolean {
    return this.panes.length > 0;
  }

  get current(): BrowsePhoto | null {
    return this.panes[this.chosen]?.photo ?? null;
  }

  open(chosen: readonly BrowsePhoto[], photos: readonly BrowsePhoto[]): void {
    this.panes.forEach((pane) => pane.close());
    this.photos = photos;
    this.chosen = 0;
    this.shared = SharedZoom.fit;
    this.panes = chosen.map((photo) => new ComparePane(this.app, this, photo));
    this.app.setFillsScreen(true);
    this.say(this.panes.length === 2
      ? 'Click the better one: the next photo takes the other place · ← → change it'
      : 'Click a photo to rate it · Esc to go back');
  }

  close(): void {
    if (!this.isOpen) return;
    const id = this.current?.id ?? null;
    for (const pane of this.panes) pane.close();
    this.panes = [];
    this.photos = [];
    this.app.setFillsScreen(false);
    this.changed();
    this.onClose?.(id);
  }

  /** The browser has other photos: panes whose photos went get the next ones, or Compare ends when there are too few. */
  replace(visible: readonly BrowsePhoto[]): void {
    const { photos: before, panes } = this;
    const photos = visible.filter(isPicture);
    const byId = new Map(photos.map((photo) => [photo.id, photo]));
    if (photos.length < panes.length) {
      // Back in the browser on one that is left.
      const kept = panes.findIndex(({ photo }) => byId.has(photo.id));
      if (!byId.has(this.current!.id) && kept >= 0) this.chosen = kept;
      return this.close();
    }
    this.photos = photos;
    const shown = new Set(panes.map(({ photo }) => photo.id));
    for (const pane of panes) {
      const { photo } = pane;
      const now = byId.get(photo.id);
      if (now) {
        if (now.modified !== photo.modified || now.size !== photo.size) pane.show(now);
        continue;
      }
      const next = PhotoOrder.nextAfterRemoval({
        previous: before.map((p) => p.id), remaining: photos.filter((p) => !shown.has(p.id)).map((p) => p.id), current: null,
        index: Math.max(0, before.findIndex((p) => p.id === photo.id)),
      });
      if (next === null) continue;
      shown.add(next);
      pane.show(byId.get(next)!);
    }
    this.changed();
  }

  sidecarsChanged(): void {
    for (const pane of this.panes) pane.sidecarsChanged();
  }

  /** [pane] was zoomed or moved: the others follow. */
  zoomed(pane: ComparePane): void {
    this.shared = pane.zoom.shared;
    for (const other of this.panes) if (other !== pane) other.zoom.apply(this.shared);
  }

  choose(pane: ComparePane): void {
    const { panes, photos } = this;
    this.chosen = panes.indexOf(pane);
    this.changed();
    if (panes.length !== 2) return;
    const last = Math.max(...panes.map((p) => this.indexOf(p)));
    const next = photos[last + 1];
    if (next) panes[1 - this.chosen].show(next);
    else this.say('That was the last photo');
  }

  say(text: string): void {
    this.flash = { id: this.flash.id + 1, text };
    this.changed();
  }

  handle(command: ViewerCommand): void {
    const { app: { culling }, app, current } = this;
    if (!current) return;
    const ids = [current.id];
    switch (command.kind) {
      case 'next': return this.step(1);
      case 'previous': return this.step(-1);
      case 'toggleZoom': return this.panes[this.chosen].zoom.toggle();
      case 'setStars': return culling.setStars(ids, command.stars);
      case 'toggleFlag': return culling.toggleFlag(ids, command.flag);
      case 'unflag': return culling.clearFlag(ids);
      case 'rotate': return void culling.rotate(ids, command.clockwise);
      case 'moveToTrash': return void app.recycle(ids);
      case 'undo': return void app.undo();
      case 'toggleFullScreen': return app.setFillsScreen(!app.fillsScreen);
      case 'dismiss':
      case 'close': return this.close();
    }
  }

  private indexOf({ photo }: ComparePane): number {
    return this.photos.findIndex((p) => p.id === photo.id);
  }

  /** The challenger's next or previous photo, stepping over the chosen one; with more than two, the next pane is chosen. */
  private step(by: 1 | -1): void {
    const { panes, photos } = this;
    if (panes.length !== 2) {
      this.chosen = (this.chosen + by + panes.length) % panes.length;
      return this.changed();
    }
    const challenger = panes[1 - this.chosen];
    let at = this.indexOf(challenger) + by;
    if (at === this.indexOf(panes[this.chosen])) at += by;
    if (photos[at]) challenger.show(photos[at]);
    else this.say(by > 0 ? 'That was the last photo' : 'That was the first photo');
    this.changed();
  }
}
