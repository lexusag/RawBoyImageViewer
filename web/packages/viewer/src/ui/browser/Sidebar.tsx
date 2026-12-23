import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Place, PlaceKind } from '../../host/index.ts';
import { useApp } from '../AppContext.ts';
import { dropsInto, dropsOnFavourites } from '../FileDrops.tsx';
import { useObserved } from '../Observable.ts';
import { isInside } from '../paths.ts';
import { Keys, useSetting } from '../settings.ts';
import { IconButton } from '../theme/controls.tsx';
import { Icon, type IconName } from '../theme/Icon.tsx';
import { useMenu } from '../theme/Menu.tsx';
import { FolderScanner } from './FolderScanner.ts';
import { folderMenu } from './menus.ts';

const PLACE_ICONS: Record<PlaceKind, IconName> = {
  home: 'home', pictures: 'picture', desktop: 'desktop', downloads: 'download', drive: 'drive', cloud: 'cloud', network: 'network',
  folder: 'folder',
};
/** Wider indents than this many levels would leave no room for the names. */
const DEEPEST_INDENT = 12;

/** Favourites, recent folders, then places as folder trees that are read as they are opened. */
export function Sidebar({ width }: { width: number }) {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const { settings, files } = app.hosts;
  const openMenu = useMenu();
  const [pinFavourites, setPinFavourites] = useSetting<boolean>(settings, Keys.pinFavourites, true);
  const [pinRecent, setPinRecent] = useSetting<boolean>(settings, Keys.pinRecent, false);
  const [places, setPlaces] = useState<Place[]>([]);
  useEffect(() => {
    let gone = false;
    void files.places().then((found) => gone || setPlaces(found), () => {});
    return () => {
      gone = true;
    };
  }, [files, browser.treeChange]);

  const { favourites, recentListed, folder } = browser;
  // Pictures is also somewhere on C: only the tree with the shorter way to the folder opens towards it.
  const nearest = folder === null ? undefined : places
    .filter(({ path }) => files.paths.same(folder, path) || isInside(folder, path, files.paths))
    .reduce<Place | undefined>((a, b) => (a && a.path.length >= b.path.length ? a : b), undefined);
  const favouritesPart = (
    <section {...dropsOnFavourites}>
      <Heading title="Favourites">
        <Pin
          on={pinFavourites} onChange={setPinFavourites}
          label={pinFavourites ? 'Favourites stay in view while the rest scrolls: click to unpin' : 'Keep favourites in view'}
        />
      </Heading>
      {favourites.length === 0 && <div className="rbv-label" style={{ padding: '0 8px 8px' }}>Star a folder, or right-click one, to keep it here.</div>}
      <Tree label="Favourites">
        {favourites.map((path) => <FolderRow key={path} path={path} title={files.paths.name(path)} icon="star" isTree />)}
      </Tree>
    </section>
  );
  const recentPart = recentListed.length > 0 && (
    <section>
      <Heading title="Recent">
        <Pin
          on={pinRecent} onChange={setPinRecent}
          label={pinRecent ? 'Recent stays in view while the rest scrolls: click to unpin' : 'Keep recent in view'}
        />
      </Heading>
      <Tree label="Recent">
        {recentListed.map((path) => (
          <FolderRow
            key={path} path={path} title={files.paths.name(path)} icon={browser.isPinnedRecent(path) ? 'pin' : 'clock'}
            subtitle={parents(path, files.paths)}
          />
        ))}
      </Tree>
    </section>
  );
  const isStripShown = pinFavourites || (pinRecent && recentPart);
  return (
    <nav className="rbv-sidebar rbv-column" style={{ width }} aria-label="Folders">
      {isStripShown && <div className="rbv-sidebar-list rbv-pinned">{pinFavourites && favouritesPart}{pinRecent && recentPart}</div>}
      <div className="rbv-sidebar-list rbv-fill">
        {!pinFavourites && favouritesPart}
        {!pinRecent && recentPart}
        <section>
          <div onContextMenu={(e) => openMenu(e, [{ label: 'Refresh Places', run: () => browser.refreshTree() }])}><Heading title="Places" /></div>
          <Tree label="Places">
            {places.map((place) => (
              <FolderRow
                key={place.path} path={place.path} title={place.name} icon={PLACE_ICONS[place.kind]} isTree followsCurrent={place === nearest}
              />
            ))}
          </Tree>
        </section>
      </div>
    </nav>
  );
}

/** Folder rows, for a screen reader; nothing without any. */
function Tree({ label, children }: { label: string; children: ReactNode[] }) {
  return children.length > 0 && <div role="tree" aria-label={label}>{children}</div>;
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <h2 className="rbv-heading">{title}{children}</h2>;
}

function Pin({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <IconButton icon="pin" size={11} label={label} on={on} filled={on} onClick={() => onChange(!on)} />;
}

/** Up to three folders above [path] ("Trip / Day 2 / Edits"), to tell apart folders of the same name. */
export function parents(path: string, paths: { parent(path: string): string | null; name(path: string): string }): string {
  const names: string[] = [];
  for (let at = paths.parent(path); at !== null && names.length < 3; at = paths.parent(at)) names.unshift(paths.name(at));
  return names.filter((name) => name !== '' && name !== '/').join(' / ');
}

/** The folder above or below [row] gets the focus. */
function focusNext(row: HTMLElement, by: number): void {
  const rows = [...row.closest('nav')!.querySelectorAll<HTMLElement>('.rbv-folder')];
  rows[rows.indexOf(row) + by]?.focus();
}

/** A folder: a click opens it in the grid, the chevron shows its subfolders. */
function FolderRow({ path, title, icon, subtitle, depth = 0, isTree = false, followsCurrent = false }: {
  path: string; title: string; icon: IconName; subtitle?: string; depth?: number;
  /** Can be opened to show its subfolders. */
  isTree?: boolean;
  /** Opens itself when the folder in the grid is inside it. */
  followsCurrent?: boolean;
}) {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const { files } = app.hosts;
  const openMenu = useMenu();
  const row = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  /** Null until they were read. */
  const [children, setChildren] = useState<string[] | null>(null);
  const { folder, treeChange } = browser;
  const isCurrent = folder !== null && files.paths.same(folder, path);

  // Read when it is opened, and again when folders may have changed.
  useEffect(() => {
    if (!isOpen) return;
    let gone = false;
    void FolderScanner.subfolders(files, path).catch(() => []).then((found) => gone || setChildren(found));
    return () => {
      gone = true;
    };
  }, [files, path, isOpen, treeChange]);

  // Never closes what the user opened.
  useEffect(() => {
    if (!followsCurrent || folder === null) return;
    if (isInside(folder, path, files.paths)) setOpen(true);
    if (isCurrent) row.current?.scrollIntoView({ block: 'nearest' });
  }, [followsCurrent, folder, path, isCurrent, files]);

  const open = () => void app.browse(path);
  return (
    <>
      <div
        ref={row} className="rbv-folder" {...dropsInto(path)} role="treeitem" tabIndex={0} aria-level={depth + 1}
        aria-expanded={isTree && children?.length !== 0 ? isOpen : undefined} aria-selected={isCurrent} aria-current={isCurrent}
        aria-label={subtitle ? `${title}, ${subtitle}` : title} title={path}
        style={{ paddingLeft: Math.min(depth, DEEPEST_INDENT) * 14 + 4 }} onClick={open} onContextMenu={(e) => openMenu(e, folderMenu(app, path, true))}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') open();
          else if (isTree && e.key === 'ArrowRight') setOpen(true);
          else if (isTree && e.key === 'ArrowLeft') setOpen(false);
          else if (e.key === 'ArrowDown') focusNext(e.currentTarget, 1);
          else if (e.key === 'ArrowUp') focusNext(e.currentTarget, -1);
          else return;
          e.preventDefault();
        }}
      >
        <button
          type="button" className="rbv-chevron" tabIndex={-1} aria-hidden aria-expanded={isOpen}
          style={{ visibility: isTree && children?.length !== 0 ? undefined : 'hidden' }}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!isOpen);
          }}
        ><Icon name="chevron" size={12} /></button>
        <Icon name={icon} size={14} />
        <div className="rbv-fill">
          <div className="rbv-ellipsis">{title}</div>
          {subtitle && <div className="rbv-label rbv-ellipsis">{subtitle}</div>}
        </div>
      </div>
      {isOpen && children?.map((child) => (
        <FolderRow key={child} path={child} title={files.paths.name(child)} icon="folder" depth={depth + 1} isTree followsCurrent={followsCurrent} />
      ))}
    </>
  );
}
