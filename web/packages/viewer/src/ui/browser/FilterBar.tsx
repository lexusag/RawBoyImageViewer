import { FlagFilter, Rating, SelectionSummary } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button, Segmented } from '../theme/controls.tsx';
import { RatingControl } from '../culling/RatingControl.tsx';
import { BIN_FOLDER } from './FolderScanner.ts';

const TITLES: Record<FlagFilter, string> = { all: 'All', picks: 'Picks', unflagged: 'Unflagged', rejects: 'Rejects' };

/** Under the grid: the rating of what is selected, which photos show, by flag and stars, and the bin. */
export function FilterBar() {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const culling = useObserved(app.culling);
  const targets = browser.targets.map((p) => p.id);
  const counts = FlagFilter.counts(browser.photos.map((p) => culling.rating(p.id)));
  return (
    <div className="rbv-bar rbv-row rbv-cull-bar">
      <RatingControl
        compact rating={targets.length === 1 ? culling.rating(targets[0]) : Rating.none} disabled={targets.length === 0}
        onStars={(stars) => culling.setStars(targets, stars)} onFlag={(flag) => culling.toggleFlag(targets, flag)}
      />
      <span className="rbv-label rbv-ellipsis rbv-fill" role="status" title={culling.message ?? undefined}>{culling.message}</span>
      <Segmented
        label="Flags" options={FlagFilter.allCases.map((f) => [f, `${TITLES[f]} ${counts[f]}`] as const)} value={browser.flagFilter}
        onChange={(flags) => browser.setRatingFilter(flags, browser.minStars)}
      />
      <select
        className="rbv-select" aria-label="Stars" value={browser.minStars}
        onChange={(e) => browser.setRatingFilter(browser.flagFilter, Number(e.target.value))}
      >
        {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? 'Any stars' : `${'★'.repeat(n)} or more`}</option>)}
      </select>
      <Button title={`Moves the rejects, their sidecars and JPEGs into the folder’s ${BIN_FOLDER}. Nothing is deleted.`} onClick={() => void culling.moveRejectsToBin(() => browser.visible)}>
        Move rejects to {BIN_FOLDER}
      </Button>
      {culling.binCount > 0 && (
        <Button title={`Moves everything in ${BIN_FOLDER} back into the folder`} onClick={() => void culling.restoreBin()}>Bin ({culling.binCount})</Button>
      )}
    </div>
  );
}

/** The selection's count and size, always there along the bottom edge. */
export function SelectionStatus() {
  const { selectionCounts } = useObserved(useApp().app.browser);
  return (
    <div className="rbv-bar rbv-row rbv-label" role="status" style={{ height: 24 }}>
      <span className="rbv-ellipsis">{SelectionSummary.text(selectionCounts)}</span>
    </div>
  );
}
