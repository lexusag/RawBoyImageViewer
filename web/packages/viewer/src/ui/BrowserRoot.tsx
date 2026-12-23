import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SelectionSummary } from '../kit/index.ts';
import { AppContext, useApp } from './AppContext.ts';
import type { AppModel } from './AppModel.ts';
import { browserKey } from './browser/keys.ts';
import { CompareView } from './compare/CompareView.tsx';
import { BrowserLayout } from './browser/layout.ts';
import { FilterBar, SelectionStatus } from './browser/FilterBar.tsx';
import { PhotoGrid } from './browser/PhotoGrid.tsx';
import { PhotoList } from './browser/PhotoList.tsx';
import { PreviewPane } from './browser/PreviewPane.tsx';
import { Dialogs } from './culling/Dialogs.tsx';
import { ExportBar } from './culling/ExportBar.tsx';
import { RecycleDialog } from './culling/RecycleDialog.tsx';
import { Sidebar } from './browser/Sidebar.tsx';
import { Toolbar } from './browser/Toolbar.tsx';
import { FileDrops } from './FileDrops.tsx';
import { useObserved } from './Observable.ts';
import { interfaceScale, Keys, useSetting } from './settings.ts';
import { Button, ResizeHandle } from './theme/controls.tsx';
import { MenuHost } from './theme/Menu.tsx';
import { installStyles } from './theme/styles.ts';
import { viewerKey } from './viewer/keys.ts';
import { ViewerView } from './viewer/ViewerView.tsx';

/** The photo browser of [app], and its viewer. It fills the element it is in, and takes the page's keys while [isActive]. */
export function BrowserRoot({ app, isActive = true }: { app: AppModel; isActive?: boolean }) {
  const { settings } = app.hosts;
  useSetting<number>(settings, Keys.uiScale, 1);
  const scale = interfaceScale(settings);
  const columns = useRef(1);
  const surroundings = useMemo(() => ({ app, scale, columns }), [app, scale]);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    installStyles();
    const measure = () => setWidth(root.current!.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      // What is asked comes first.
      if (e.defaultPrevented || app.isAsking) return;
      if (isHelpKey(e) && (e.key !== '?' || !isText(e.target))) {
        e.preventDefault();
        return app.showHelp();
      }
      const view = [app.viewer, app.compare].find((v) => v.isOpen);
      if (view) {
        if (!belongsTo(e) && viewerKey(view, e)) e.preventDefault();
        return;
      }
      const search = root.current!.querySelector<HTMLInputElement>('[data-rbv-search]');
      if (e.code === 'KeyF' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) search?.select();
      else if (belongsTo(e) || !browserKey(app, e, columns.current)) return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [app, isActive]);

  return (
    <div ref={root} className="rbv-root" style={{ zoom: scale }} onContextMenu={(e) => isText(e.target) || e.preventDefault()}>
      <AppContext value={surroundings}>
        <MenuHost scale={scale}>{width > 0 && <Panes width={width} />}</MenuHost>
        <ViewerView />
        <CompareView />
        <FileDrops root={root} isActive={isActive} />
        <Dialogs />
        <RecycleDialog />
      </AppContext>
    </div>
  );
}

const isText = (target: EventTarget | null) => target instanceof HTMLInputElement && target.type !== 'range';

/** "?" by what it types, for it is somewhere else on every layout. */
const isHelpKey = ({ key, code, ctrlKey, altKey }: KeyboardEvent) =>
  code === 'F1' || (ctrlKey && !altKey && code === 'Slash') || (key === '?' && !ctrlKey && !altKey);

/** Whether the element with the focus wants this key itself: text everywhere, controls those that change or press them. */
function belongsTo({ target, code, ctrlKey }: KeyboardEvent): boolean {
  if (isText(target) || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return true;
  if (ctrlKey || !(target instanceof Element)) return false;
  if (target instanceof HTMLSelectElement || target instanceof HTMLInputElement) return code !== 'Escape' && code !== 'Backspace';
  return (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') && target.closest('button, a, [role=button]') !== null;
}

function Panes({ width }: { width: number }) {
  const { app, scale } = useApp();
  const browser = useObserved(app.browser);
  const isOpen = browser.folder !== null;
  const showPreview = browser.showPreview && isOpen;
  const layout = BrowserLayout.resolve(width, { sidebar: browser.size('sidebarWidth'), preview: browser.size('previewWidth') }, showPreview);
  return (
    <div style={{ display: 'flex', height: '100%' }}>
      <Sidebar width={layout.sidebarWidth} />
      <ResizeHandle
        label="Width of the folders" width={layout.sidebarWidth} range={layout.sidebarRange} growsRight scale={scale}
        onResize={(w) => browser.setSize('sidebarWidth', w)}
      />
      <main className="rbv-column rbv-fill" data-rbv-photos="">
        <Toolbar width={layout.mainWidth} />
        <div className="rbv-fill" style={{ display: 'flex' }}>
          <div className="rbv-column rbv-fill"><Content /></div>
          {showPreview && (
            <>
              <ResizeHandle
                label="Width of the preview" width={layout.previewWidth} range={layout.previewRange} scale={scale}
                onResize={(w) => browser.setSize('previewWidth', w)}
              />
              <PreviewPane width={layout.previewWidth} />
            </>
          )}
        </div>
        <ExportBar />
        {isOpen && browser.photos.length > 0 && <FilterBar />}
        {isOpen && browser.items.length > 0 && <SelectionStatus />}
      </main>
    </div>
  );
}

function Content() {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const { loadError, folder, subfolders, filter } = browser;
  if (folder === null) {
    if (browser.opening !== null) return null;
    const pick = app.hosts.shell?.can.pickFolder;
    return (
      <EmptyState title="Open a folder of photos" detail={`Pick one on the left${pick ? ', or press Ctrl+O' : ''}.`}>
        {pick && <Button primary onClick={() => void app.chooseFolder()}>Open…</Button>}
      </EmptyState>
    );
  }
  if (loadError !== null) return <EmptyState title={loadError} />;
  // The scroller belongs to one folder: the next one starts at its top.
  if (browser.items.length > 0) return browser.viewMode === 'list' ? <PhotoList key={folder} /> : <PhotoGrid key={folder} />;
  if (browser.isRatingFiltered && browser.photos.length > 0) {
    return (
      <EmptyState title="No photos match the rating filter">
        <Button primary onClick={() => browser.setRatingFilter('all', 0)}>Show all</Button>
      </EmptyState>
    );
  }
  if (filter !== '') return <EmptyState title={`Nothing matches “${filter}”`} />;
  if (subfolders.length === 0) return <EmptyState title="No photos here" detail="Folders are on the left." />;
  return (
    <EmptyState title="No photos here" detail={`It has ${SelectionSummary.counted(subfolders.length, 'subfolder')}.`}>
      <Button primary onClick={() => (browser.showFolders = true)}>Show folders</Button>
    </EmptyState>
  );
}

function EmptyState({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="rbv-empty">
      <div className="rbv-title">{title}</div>
      {detail && <div className="rbv-label">{detail}</div>}
      {children}
    </div>
  );
}
