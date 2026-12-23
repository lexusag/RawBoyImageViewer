import { DesignTokens } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { ResizeHandle } from '../theme/controls.tsx';
import { Icon } from '../theme/Icon.tsx';
import type { GridEntry, SizeName } from './BrowserModel.ts';
import { CellScroller } from './CellScroller.tsx';
import { dateText, kindText, sizeText } from './describe.ts';
import { useEntryMenu } from './PhotoGrid.tsx';
import { PhotoThumbnail, RatingBadge } from './pictures.tsx';

const ROW_HEIGHT = 36;
const COLUMN_RANGE = [48, 320] as const;
const COLUMNS: { name: SizeName; title: string }[] = [
  { name: 'dateColumn', title: 'Shot' }, { name: 'kindColumn', title: 'Kind' }, { name: 'sizeColumn', title: 'Size' },
];

const columnClass = (name: SizeName) => `rbv-list-column rbv-${name}${name === 'sizeColumn' ? ' rbv-end' : ''}`;

/** The folder's photos as rows. The lines between the titles are dragged to resize the columns. */
export function PhotoList() {
  const { app, scale } = useApp();
  const browser = useObserved(app.browser);
  return (
    <div className="rbv-list rbv-column rbv-fill">
      <div className="rbv-list-head">
        <span className="rbv-list-picture" />
        <span className="rbv-list-name">Name</span>
        {COLUMNS.map(({ name, title }) => (
          <div key={name} className={columnClass(name)} style={{ width: browser.size(name) }}>
            <ResizeHandle
              label={`Width of ${title}`} width={browser.size(name)} range={COLUMN_RANGE} scale={scale}
              onResize={(width) => browser.setSize(name, width)}
            />
            <div className="rbv-ellipsis">{title}</div>
          </div>
        ))}
        <span className="rbv-list-rating">Rating</span>
      </div>
      <CellScroller
        label="Photos"
        grid={(width, count) => ({
          count, columns: 1, cellWidth: Math.max(width - 2 * DesignTokens.spacing.md, 0), cellHeight: ROW_HEIGHT, gap: 2,
          padding: { x: DesignTokens.spacing.md, y: DesignTokens.spacing.sm },
        })}
        cell={(entry, isSelected) => <Row entry={entry} isSelected={isSelected} />}
      />
    </div>
  );
}

function Row({ entry, isSelected }: { entry: GridEntry; isSelected: boolean }) {
  const { app } = useApp();
  const { browser } = app;
  const sidecars = useObserved(app.sidecars);
  const onContextMenu = useEntryMenu(entry);
  const row = { className: 'rbv-list-row', 'aria-selected': isSelected, style: { height: ROW_HEIGHT }, onContextMenu };
  if (entry.kind !== 'photo') {
    const name = entry.kind === 'parent' ? 'Up a folder' : app.hosts.files.paths.name(entry.path);
    return (
      <div {...row} title={entry.path}>
        <span className="rbv-list-picture"><Icon name={entry.kind === 'parent' ? 'upFolder' : 'folder'} filled={entry.kind === 'folder'} /></span>
        <span className="rbv-list-name rbv-ellipsis">{name}</span>
      </div>
    );
  }
  const { photo } = entry;
  const texts: Record<string, string> = { dateColumn: dateText(photo.date), kindColumn: kindText(photo), sizeColumn: sizeText(photo) };
  return (
    <div {...row}>
      <span className="rbv-list-picture">
        <PhotoThumbnail photo={photo} orientation={sidecars.orientation(photo.id)} crop={sidecars.crop(photo.id)} />
      </span>
      <span className="rbv-list-name rbv-ellipsis" title={photo.id}>{photo.id}</span>
      {COLUMNS.map(({ name }) => (
        <span key={name} className={`${columnClass(name)} rbv-ellipsis`} style={{ width: browser.size(name) }}>
          {texts[name]}
        </span>
      ))}
      <span className="rbv-list-rating"><RatingBadge rating={sidecars.rating(photo.id)} /></span>
    </div>
  );
}
