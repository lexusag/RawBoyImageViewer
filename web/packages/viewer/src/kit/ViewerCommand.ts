import type { PanelEdge } from './EdgeZones.ts';
import type { Flag } from './Rating.ts';

/** What can be done with photos' files (the app decides how: sheets, panels, the system's share menu). */
export type FileAction =
  | { readonly kind: 'export' | 'copyTo' | 'moveTo' | 'clipboard' | 'share' | 'collage' }
  /** Open in the app at this path (Send to). */
  | { readonly kind: 'sendTo'; readonly app: string }
  /** Add to RawBoy Desktop's Auto batch as Looks, Film or As is; null asks. */
  | { readonly kind: 'sendToAuto'; readonly as: AutoImport | null }
  /** Add the videos to the timeline of RawBoy Desktop's Video mode. */
  | { readonly kind: 'sendToVideo' }
  /** Add the raws to RawBoy Desktop's Packer. */
  | { readonly kind: 'sendToPacker' };

/**
 * A RawBoy Desktop link, or null when a path can't be written in one: Windows allows names that aren't valid Unicode
 * (half a surrogate pair). `/` and `:` stay readable, as in the Mac app's links.
 */
function desktopLink(host: string, query: readonly (readonly [name: string, value: string])[]): string | null {
  try {
    const encoded = query.map(([name, value]) => `${name}=${encodeURIComponent(value).replace(/%2F/g, '/').replace(/%3A/g, ':')}`);
    return `rawboy-desktop://${host}?${encoded.join('&')}`;
  } catch {
    return null;
  }
}

/** The link RawBoy Desktop's Video mode takes clips from: `rawboy-desktop://video?path=/a/b.mov&path=…`. */
export const VideoImport = {
  link: (paths: readonly string[]): string | null => desktopLink('video', paths.map((path) => ['path', path])),
};

/**
 * How RawBoy Auto takes photos sent to it (its "New photos" choice): a film LUT on the automatic develop, developed as
 * film, or as they are (no automatic edits; raws get only their measured denoise).
 */
export type AutoImport = 'looks' | 'film' | 'plain';

const autoLabels: Record<AutoImport, string> = { looks: 'Looks', film: 'Film', plain: 'As is' };

export const AutoImport = {
  allCases: ['looks', 'film', 'plain'] as readonly AutoImport[],

  label: (how: AutoImport): string => autoLabels[how],

  /**
   * RawBoy Desktop's link for adding [paths] (photos and folders) to Auto's batch this way:
   * `rawboy-desktop://auto?as=film&path=/a/b.RAF&path=…`.
   */
  link: (how: AutoImport, paths: readonly string[]): string | null =>
    desktopLink('auto', [['as', how], ...paths.map((path) => ['path', path] as const)]),
};

/**
 * What the viewer can be asked to do, whatever the input (keys, mouse, trackpad, touch, a panel's button). Each platform
 * maps its own events onto these.
 */
export type ViewerCommand =
  | { readonly kind: 'next' | 'previous' | 'first' | 'last' }
  | { readonly kind: 'go'; readonly to: number }
  /** Fit ↔ 1:1 at the pointer (or the centre). */
  | { readonly kind: 'toggleZoom' }
  /** + / − (also the numpad's): zoom in or out a step around the centre. */
  | { readonly kind: 'zoomIn' | 'zoomOut' }
  /** Esc: closes showing panels first, then the viewer. */
  | { readonly kind: 'dismiss' }
  /** Back to the browser. */
  | { readonly kind: 'close' }
  /** Screen-filling ↔ ordinary window. */
  | { readonly kind: 'toggleFullScreen' }
  /** I, M, B (or a swipe in from the edge): show or hide an edge's panel. */
  | { readonly kind: 'togglePanel' | 'togglePin'; readonly edge: PanelEdge }
  /** Tab: hide every panel, pinned ones too. */
  | { readonly kind: 'toggleChrome' }
  /** J (or a click on the histogram): show clipped highlights red and crushed shadows blue, as RawBoy does. */
  | { readonly kind: 'toggleClipping' }
  /** 1–5 (0: none): stars; the same number again clears them. */
  | { readonly kind: 'setStars'; readonly stars: number }
  /** P / X: pick or reject; the same key again unflags. */
  | { readonly kind: 'toggleFlag'; readonly flag: Flag }
  /** U. */
  | { readonly kind: 'unflag' }
  /** [ / ]: a quarter turn, lossless (kept in the sidecar). */
  | { readonly kind: 'rotate'; readonly clockwise: boolean }
  /** R: raws developed by the app instead of the camera's embedded JPEG (RawBoy Browser's "real previews"). */
  | { readonly kind: 'toggleRealPreview' }
  /** S: a slideshow from the photo on screen. */
  | { readonly kind: 'toggleSlideshow' }
  /** Compare the photo on screen with the next ones (menu and action panel only, no key). */
  | { readonly kind: 'compare' }
  /** C: draw a crop (kept RawBoy's way, in the sidecar). */
  | { readonly kind: 'crop' }
  /** Undo (⌘Z, Ctrl+Z): the last rating, move to the bin or to the Trash. */
  | { readonly kind: 'undo' }
  /** To the Trash or the Recycle Bin (⌘⌫, Delete). */
  | { readonly kind: 'moveToTrash' }
  /** Export, copy or move the photo, put it on the clipboard, share it. */
  | { readonly kind: 'file'; readonly action: FileAction }
  /** Show the photo's file in the file manager. */
  | { readonly kind: 'revealFile' }
  /** Open the photo in the external editor. */
  | { readonly kind: 'openInEditor' };
