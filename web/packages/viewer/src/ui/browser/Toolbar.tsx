import { useRef } from 'react';
import { DesignTokens, SelectionSummary } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button, IconButton, Segmented } from '../theme/controls.tsx';
import { Icon } from '../theme/Icon.tsx';
import type { BrowserModel } from './BrowserModel.ts';
import { BrowserLayout } from './layout.ts';

const { counted } = SelectionSummary;

const THUMBNAIL_RANGE = [112, 320] as const;

/** The folder's path and count, what the grid shows, search, order and thumbnail size. */
export function Toolbar({ width }: { width: number }) {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const { folder } = browser;
  const isFavourite = folder !== null && browser.isFavourite(folder);
  const title = (
    <div className="rbv-column rbv-fill">
      <div className="rbv-title rbv-ellipsis">{folder === null ? 'RawBoy Viewer' : app.hosts.files.paths.name(folder)}</div>
      <div className="rbv-label" style={{ display: 'flex' }}>
        {folder !== null && <span className="rbv-ellipsis" title={folder}>{folder}</span>}
        <span style={{ flex: 'none', whiteSpace: 'pre' }}>{folder !== null && ' · '}{summary(browser)}</span>
      </div>
    </div>
  );
  const buttons = (
    <div className="rbv-row" style={{ gap: 4 }}>
      <IconButton icon="arrowUp" label="Up a folder (Ctrl+↑)" disabled={folder === null} onClick={() => void browser.goUp()} />
      <IconButton
        icon="folder" label={browser.showFolders ? 'Hide folders in the grid' : 'Show folders in the grid'} on={browser.showFolders}
        filled={browser.showFolders} onClick={() => (browser.showFolders = !browser.showFolders)}
      />
      {browser.viewMode === 'list'
        ? <IconButton icon="grid" label="Show thumbnails" onClick={() => (browser.viewMode = 'grid')} />
        : <IconButton icon="list" label="Show a list" onClick={() => (browser.viewMode = 'list')} />}
      <IconButton
        icon="preview" label={browser.showPreview ? 'Hide the preview' : 'Show a preview of the photo'} on={browser.showPreview}
        onClick={() => (browser.showPreview = !browser.showPreview)}
      />
      {folder !== null && (
        <IconButton
          icon="star" label={isFavourite ? 'Remove from Favourites' : 'Add to Favourites'} on={isFavourite} filled={isFavourite}
          onClick={() => browser.toggleFavourite(folder)}
        />
      )}
      {folder !== null && app.actions.canExport && (
        <>
          <IconButton icon="newFolder" label="New folder (Ctrl+Shift+N)" onClick={() => void app.actions.newFolder()} />
          <IconButton
            icon="export" label="Export (Ctrl+Shift+E)" disabled={browser.targets.length + browser.selection.size === 0} onClick={() => app.actions.export()}
          />
        </>
      )}
      <IconButton icon="help" label="Keys and gestures (F1)" onClick={() => app.showHelp()} />
      {app.hosts.shell?.can.pickFolder && <Button onClick={() => void app.chooseFolder()}>Open…</Button>}
    </div>
  );
  const sortAndSize = (
    <>
      <Segmented
        label="Order" options={[['date', 'Shoot date'], ['name', 'Name']]} value={browser.sort} onChange={(sort) => (browser.sort = sort)}
      />
      {browser.viewMode === 'grid' && (
        <input
          type="range" className="rbv-slider" min={THUMBNAIL_RANGE[0]} max={THUMBNAIL_RANGE[1]} title="Thumbnail size" aria-label="Thumbnail size"
          value={browser.size('thumbnailSize')} onChange={(e) => browser.setSize('thumbnailSize', e.target.valueAsNumber)}
        />
      )}
    </>
  );
  if (width >= BrowserLayout.toolbarSingleRow) {
    return <div className="rbv-toolbar rbv-row">{title}{buttons}<Search />{sortAndSize}</div>;
  }
  return (
    <div className="rbv-toolbar rbv-column" style={{ gap: DesignTokens.spacing.sm }}>
      <div className="rbv-row">{title}{buttons}</div>
      <div className="rbv-row rbv-tight"><Search /><div className="rbv-fill" />{sortAndSize}</div>
    </div>
  );
}

function summary(browser: BrowserModel): string {
  if (browser.opening !== null) return 'opening…';
  if (browser.folder === null) return 'No folder open';
  const parts = [counted(browser.photos.length, 'photo')];
  if (browser.showFolders && browser.subfolders.length > 0) parts.unshift(counted(browser.subfolders.length, 'folder'));
  if (browser.selection.size > 1) parts.push(`${browser.selection.size} selected`);
  if (browser.isReadingDates) parts.push('reading dates…');
  return parts.join(' · ');
}

function Search() {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="rbv-search">
      <Icon name="search" />
      <input
        ref={field} type="text" placeholder="Search names" aria-label="Search names" spellCheck={false} data-rbv-search=""
        value={browser.filter} onChange={(e) => (browser.filter = e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          browser.filter = '';
          e.currentTarget.blur();
        }}
      />
      {browser.filter !== '' && (
        <button
          type="button" title="Clear the search" aria-label="Clear the search"
          onClick={() => {
            browser.filter = '';
            field.current?.focus();
          }}
        ><Icon name="close" size={12} /></button>
      )}
    </div>
  );
}
