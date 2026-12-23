import type { AppModel } from '../AppModel.ts';
import type { MenuItem } from '../theme/Menu.tsx';
import type { BrowsePhoto } from './FolderScanner.ts';

const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {});

function reveal({ hosts: { files } }: AppModel, path: string): MenuItem[] {
  return files.can.reveal ? [{ label: 'Show in File Explorer', run: () => void files.reveal(path).catch(() => {}) }] : [];
}

/** A photo's menu; what changes photos is for all of the selection when the photo is in it. */
export function photoMenu(app: AppModel, photo: BrowsePhoto): MenuItem[] {
  const { browser, culling, viewer } = app;
  const isOneOfMany = !viewer.isOpen && browser.selection.has(photo.id);
  const ids = () => (isOneOfMany ? browser.targets.map((p) => p.id) : [photo.id]);
  return [
    { label: 'Open', run: () => app.openPhoto(photo.id) },
    ...reveal(app, photo.path),
    null,
    ...(photo.type === 'video' ? [] : [
      { label: 'Rotate Left', run: () => void culling.rotate(ids(), false) },
      { label: 'Rotate Right', run: () => void culling.rotate(ids(), true) },
      { label: 'Compare', run: () => app.openCompare(ids()) },
      ...(viewer.isOpen ? [] : [{ label: 'Slideshow', run: () => app.openSlideshow(photo.id) }]),
      null,
    ]),
    { label: 'Copy File Name', run: () => copy(photo.id) },
    { label: 'Copy File Path', run: () => copy(photo.path) },
    ...(app.canRecycle ? [null, { label: 'Move to Recycle Bin', run: () => void (viewer.isOpen ? viewer.handle({ kind: 'moveToTrash' }) : app.recycle(ids())) }] : []),
  ];
}

/** A folder's menu in the grid, or with [inSidebar] there. */
export function folderMenu(app: AppModel, path: string, inSidebar = false): MenuItem[] {
  const { browser, hosts } = app;
  return [
    ...(inSidebar ? [] : [{ label: 'Open', run: () => void app.browse(path) }]),
    { label: browser.isFavourite(path) ? 'Remove from Favourites' : 'Add to Favourites', run: () => browser.toggleFavourite(path) },
    { label: browser.isPinnedRecent(path) ? 'Unpin from Recent' : 'Pin to Recent', run: () => browser.togglePinnedRecent(path) },
    ...reveal(app, path),
    ...(inSidebar ? [{ label: 'Refresh Places', run: () => browser.refreshTree() }] : []),
    null,
    { label: 'Copy Folder Name', run: () => copy(hosts.files.paths.name(path)) },
    { label: 'Copy Folder Path', run: () => copy(path) },
  ];
}
