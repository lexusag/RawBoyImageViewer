import { AutoImport } from '../../kit/index.ts';
import type { AppModel } from '../AppModel.ts';
import type { Targets } from '../culling/FileActions.ts';
import type { MenuItem } from '../theme/Menu.tsx';
import type { BrowsePhoto } from './FolderScanner.ts';

const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {});

function reveal({ hosts: { files } }: AppModel, path: string): MenuItem[] {
  return files.can.reveal ? [{ label: 'Show in File Explorer', run: () => void files.reveal(path).catch(() => {}) }] : [];
}

/** Copy, and into another folder, for photos and folders. */
function sending({ actions, hosts: { files, shell } }: AppModel, targets: () => Targets): MenuItem[] {
  const into = (how: 'copy' | 'move'): MenuItem[] => [
    ...actions.recentDestinations.map((folder) => ({ label: files.paths.name(folder) || folder, title: folder, run: () => void actions.sendTo(how, folder, targets()) })),
    ...(actions.recentDestinations.length > 0 ? [null] : []),
    { label: 'Choose a Folder…', run: () => void actions.sendTo(how, undefined, targets()) },
  ];
  return [
    ...(actions.canCopy ? [{ label: 'Copy', run: () => void actions.copy(targets()) }] : []),
    ...(actions.canPlace && shell?.can.pickFolder ? [{ label: 'Copy to', more: () => into('copy') }, { label: 'Move to', more: () => into('move') }] : []),
  ];
}

/** RawBoy Auto, with the ways it can take photos. */
function toAuto({ actions }: AppModel, targets: () => Targets): MenuItem[] {
  if (!actions.canSendToRawBoy) return [];
  const ways = () => AutoImport.allCases.map((how) => ({ label: AutoImport.label(how), run: () => void actions.sendToAuto(how, targets()) }));
  return [{ label: 'Send to RawBoy Auto', more: ways }];
}

function toPacker({ actions }: AppModel, targets: () => Targets): MenuItem[] {
  return actions.canSendToPacker(targets()) ? [{ label: 'Send to RawBoy Packer', run: () => void actions.sendToPacker(targets()) }] : [];
}

/** A photo's menu; what changes photos is for all of the selection when the photo is in it. */
export function photoMenu(app: AppModel, photo: BrowsePhoto): MenuItem[] {
  const { browser, culling, viewer, actions, hosts: { shell } } = app;
  const isOneOfMany = !viewer.isOpen && browser.selection.has(photo.id);
  const targets = (): Targets => (isOneOfMany ? actions.targets : { photos: [photo], folders: [] });
  const ids = () => targets().photos.map((p) => p.id);
  const canChange = actions.canPlace;
  const openWith = async (): Promise<MenuItem[]> => [
    ...(await actions.appsFor(photo)).map((program) => ({ label: program.name, run: () => void actions.openWith(targets().photos, program) })),
    null,
    { label: 'Another Program…', run: () => void actions.openWith([photo], null) },
  ];
  return [
    { label: 'Open', run: () => app.openPhoto(photo.id) },
    ...(shell?.can.openFiles ? [{ label: 'Open with', more: openWith }] : []),
    ...(photo.type === 'video' || !actions.canSendToRawBoy ? [] : [
      { label: 'Edit in RawBoy Pro', run: () => void actions.openInEditor([photo]) }, ...toAuto(app, targets), ...toPacker(app, targets),
    ]),
    ...reveal(app, photo.path),
    null,
    ...(photo.type === 'video' ? [] : [
      { label: 'Rotate Left', run: () => void culling.rotate(ids(), false) },
      { label: 'Rotate Right', run: () => void culling.rotate(ids(), true) },
      { label: 'Compare', run: () => app.openCompare(ids()) },
      ...(viewer.isOpen ? [] : [{ label: 'Slideshow', run: () => app.openSlideshow(photo.id) }]),
      null,
    ]),
    ...sending(app, targets),
    ...(canChange && !viewer.isOpen ? [{ label: 'Rename…', run: () => void actions.rename(targets().photos) }] : []),
    ...(canChange && photo.type !== 'video' ? [{ label: 'Export…', run: () => actions.export(targets()) }] : []),
    ...(canChange && targets().photos.length > 1 ? [{ label: 'Collage…', run: () => actions.collage(targets().photos) }] : []),
    ...(canChange && actions.withSidecars(targets().photos).length > 0
      ? [{ label: 'Reset Sidecars…', run: () => void actions.resetSidecars(targets().photos) }] : []),
    null,
    { label: 'Copy File Name', run: () => copy(photo.id) },
    { label: 'Copy File Path', run: () => copy(photo.path) },
    ...(app.canRecycle ? [null, {
      label: 'Move to Recycle Bin', run: () => void (viewer.isOpen ? viewer.handle({ kind: 'moveToTrash' }) : isOneOfMany ? app.recycleSelected() : app.recycle(ids())),
    }] : []),
  ];
}

/** A folder's menu in the grid, or with [inSidebar] there. */
export function folderMenu(app: AppModel, path: string, inSidebar = false): MenuItem[] {
  const { browser, actions, hosts: { files } } = app;
  const targets = () => actions.targets;
  const handedOn = () => (inSidebar ? { photos: [], folders: [path] } : targets());
  return [
    ...(inSidebar ? [] : [{ label: 'Open', run: () => void app.browse(path) }]),
    { label: browser.isFavourite(path) ? 'Remove from Favourites' : 'Add to Favourites', run: () => browser.toggleFavourite(path) },
    { label: browser.isPinnedRecent(path) ? 'Unpin from Recent' : 'Pin to Recent', run: () => browser.togglePinnedRecent(path) },
    ...reveal(app, path),
    ...(inSidebar ? [{ label: 'Refresh Places', run: () => browser.refreshTree() }] : []),
    null,
    ...toAuto(app, handedOn), ...toPacker(app, handedOn),
    ...(inSidebar ? [] : sending(app, targets)),
    ...(files.can.write ? [{ label: 'New Folder…', run: () => void actions.newFolder(path) }] : []),
    // Folders in the grid are in the open one, where a rename can be undone.
    ...(files.can.moveFolders && !inSidebar ? [{ label: 'Rename…', run: () => void actions.renameFolder(path) }] : []),
    ...(actions.canExport ? [{ label: 'Export…', run: () => actions.export(inSidebar ? { photos: [], folders: [path] } : targets()) }] : []),
    null,
    { label: 'Copy Folder Name', run: () => copy(files.paths.name(path)) },
    { label: 'Copy Folder Path', run: () => copy(path) },
    ...(app.canRecycle && !inSidebar ? [null, { label: 'Move to Recycle Bin', run: () => void app.recycleSelected() }] : []),
  ];
}

/** Between the photos: what is for the open folder. */
export function emptyMenu({ browser, actions, hosts: { files, shell } }: AppModel): MenuItem[] {
  return [
    ...(files.can.write ? [{ label: 'New Folder…', run: () => void actions.newFolder() }] : []),
    ...(files.can.write && shell?.can.pasteFiles ? [{ label: 'Paste', run: () => void actions.paste() }] : []),
    { label: 'Select All', run: () => browser.selectAll() },
  ];
}
