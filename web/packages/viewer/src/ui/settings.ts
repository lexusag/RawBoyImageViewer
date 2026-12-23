import { useCallback, useSyncExternalStore } from 'react';
import type { SettingsStore } from '../host/index.ts';

/** The settings' names, the Mac app's: `BrowserModel.Keys` and `SettingsKeys`. */
export const Keys = {
  sort: 'browser.sort',
  thumbnailSize: 'browser.thumbnailSize',
  recent: 'browser.recentFolders',
  pinnedRecent: 'browser.pinnedRecentFolders',
  lastFolder: 'browser.lastFolder',
  showFolders: 'browser.showFolders',
  favourites: 'browser.favourites',
  viewMode: 'browser.viewMode',
  showPreview: 'browser.showPreview',
  sidebarWidth: 'browser.sidebarWidth',
  previewWidth: 'browser.previewWidth',
  dateColumn: 'browser.dateColumn',
  kindColumn: 'browser.kindColumn',
  sizeColumn: 'browser.sizeColumn',
  pinFavourites: 'browser.pinFavourites',
  pinRecent: 'browser.pinRecent',
  openLastFolder: 'browser.openLastFolder',
  pinnedEdges: 'viewer.pinnedEdges',
  /** "zoom", or "navigate" */
  wheel: 'viewer.wheel',
  realPreview: 'viewer.realPreview',
  slideshowSeconds: 'viewer.slideshowSeconds',
  slideshowRandom: 'viewer.slideshowRandom',
  uiScale: 'app.uiScale',
  cacheLimitMB: 'cache.limitMB',
  autoAdvance: 'culling.autoAdvance',
  /** The Recycle Bin of a synced folder was explained once. */
  syncedBinExplained: 'culling.syncedTrashNoticeShown',
  recycleWithoutAsking: 'culling.trashPhotosWithoutAsking',
  /** JSON, as the presets */
  exportOptions: 'export.options',
  exportDestination: 'export.destination',
  exportPresets: 'export.presets',
  exportCustomLongEdge: 'export.customLongEdge',
  /** Where Copy to and Move to went lately. */
  recentDestinations: 'files.recentDestinations',
  renameTemplate: 'rename.template',
  renameStart: 'rename.start',
  renamePresets: 'rename.presets',
} as const;

/** The choices for Interface size. */
export const UI_SCALES = [0.85, 1, 1.15, 1.3, 1.5] as const;

/** The choices for the thumbnail cache's size, in MB. */
export const CACHE_LIMITS = [250, 500, 1000, 2000, 5000, 10000] as const;
const DEFAULT_CACHE_LIMIT = 1000;

/** The value of [key], or [fallback] while it has none of that type. */
export function setting<T extends string | number | boolean>(store: SettingsStore, key: string, fallback: T): T {
  const value = store.get(key);
  return typeof value === typeof fallback ? (value as T) : fallback;
}

/** What [key] keeps as JSON; null while it is nothing readable. */
export function savedJson(store: SettingsStore, key: string): unknown {
  try {
    return JSON.parse(store.string(key) ?? 'null');
  } catch {
    return null;
  }
}

/** `@ViewerSetting`: the value of [key], kept up to date, and how to change it. */
export function useSetting<T extends string | number | boolean>(
  store: SettingsStore, key: string, fallback: T,
): [T, (value: T) => void] {
  const subscribe = useCallback((listener: () => void) => store.onChange((changed) => changed === key && listener()), [store, key]);
  const get = () => setting(store, key, fallback);
  return [useSyncExternalStore(subscribe, get, get), useCallback((value: T) => store.set(key, value), [store, key])];
}

/** Interface size, 1 = as designed. */
export function interfaceScale(store: SettingsStore): number {
  const scale = store.number(Keys.uiScale);
  return scale >= 0.5 && scale <= 2 ? scale : 1;
}

/** How large the thumbnails on disk may get, in MB: 1 GB unless chosen. */
export function cacheLimitMB(store: SettingsStore): number {
  const megabytes = store.number(Keys.cacheLimitMB);
  return megabytes >= 50 ? megabytes : DEFAULT_CACHE_LIMIT;
}
