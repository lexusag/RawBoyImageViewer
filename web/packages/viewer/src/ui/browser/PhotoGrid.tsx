import { memo, type MouseEvent } from 'react';
import { DesignTokens } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Icon } from '../theme/Icon.tsx';
import { useMenu } from '../theme/Menu.tsx';
import type { GridEntry } from './BrowserModel.ts';
import { CellScroller } from './CellScroller.tsx';
import type { BrowsePhoto } from './FolderScanner.ts';
import { CellGrid } from './layout.ts';
import { folderMenu, photoMenu } from './menus.ts';
import { spokenRating } from '../culling/describe.ts';
import { PhotoThumbnail, RatingBadge, type PhotoLooks } from './pictures.tsx';

const GAP = 10;
const PADDING = DesignTokens.spacing.md;
/** The gap above the name, and the name. */
const NAME = 22;

/** The folder's photos as thumbnails, after its subfolders when those are shown. */
export function PhotoGrid() {
  const { app } = useApp();
  const size = useObserved(app.browser).size('thumbnailSize');
  return (
    <CellScroller
      label="Photos"
      grid={(width, count) => ({
        count, columns: CellGrid.columnsIn(width, size, GAP, PADDING), cellWidth: size, cellHeight: size * 0.75 + NAME, gap: GAP,
        padding: { x: PADDING, y: PADDING },
      })}
      cell={(entry) => <Tile entry={entry} size={size} />}
    />
  );
}

/** Opens the menu of [entry]; what isn't selected yet is selected first. */
export function useEntryMenu(entry: GridEntry) {
  const { app } = useApp();
  const openMenu = useMenu();
  return (e: MouseEvent) => {
    if (entry.kind === 'parent') return e.preventDefault();
    app.browser.selectForContextMenu(entry.id);
    openMenu(e, entry.kind === 'photo' ? photoMenu(app, entry.photo) : folderMenu(app, entry.path));
  };
}

function Tile({ entry, size }: { entry: GridEntry; size: number }) {
  const { app } = useApp();
  const culling = useObserved(app.culling);
  const onContextMenu = useEntryMenu(entry);
  if (entry.kind === 'photo') {
    return (
      <div onContextMenu={onContextMenu}>
        <PhotoTile
          photo={entry.photo} size={size} rating={culling.rating(entry.id)} orientation={culling.orientation(entry.id)}
          crop={culling.crop(entry.id)} hasSidecar={culling.has(entry.id)}
        />
      </div>
    );
  }
  const name = entry.kind === 'parent' ? 'Up a folder' : app.hosts.files.paths.name(entry.path);
  return (
    <div onContextMenu={onContextMenu} title={entry.path}>
      <div className="rbv-picture" style={{ height: size * 0.75 }}>
        <Icon name={entry.kind === 'parent' ? 'upFolder' : 'folder'} size={size * 0.24} filled={entry.kind === 'folder'} />
      </div>
      <div className="rbv-name rbv-ellipsis">{name}</div>
    </div>
  );
}

const PhotoTile = memo(function PhotoTile({ photo, size, rating, orientation, crop, hasSidecar }: {
  photo: BrowsePhoto; size: number; hasSidecar: boolean;
} & PhotoLooks) {
  return (
    <>
      <div className={`rbv-picture${rating.flag === 'reject' ? ' rbv-rejected' : ''}`} style={{ height: size * 0.75 }}>
        <PhotoThumbnail photo={photo} orientation={orientation} crop={crop} />
        <div className="rbv-badges rbv-start"><RatingBadge rating={rating} /></div>
        <div className="rbv-badges">
          {hasSidecar && <span className="rbv-badge">XMP</span>}
          {photo.type === 'video' && <span className="rbv-badge">VIDEO</span>}
          {photo.type === 'raw' && <span className="rbv-badge">{photo.group.companions.length === 0 ? 'RAW' : 'RAW+'}</span>}
        </div>
      </div>
      <div className="rbv-name rbv-ellipsis" title={photo.id} aria-label={[photo.id, spokenRating(rating)].filter(Boolean).join(', ')}>{photo.id}</div>
    </>
  );
});
