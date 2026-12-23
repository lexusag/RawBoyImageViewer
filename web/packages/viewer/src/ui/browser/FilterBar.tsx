import { FlagFilter, SelectionSummary } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Segmented } from '../theme/controls.tsx';

const TITLES: Record<FlagFilter, string> = { all: 'All', picks: 'Picks', unflagged: 'Unflagged', rejects: 'Rejects' };

/** Under the grid: which photos it shows, by flag and stars. */
export function FilterBar() {
  const { app } = useApp();
  const browser = useObserved(app.browser);
  const sidecars = useObserved(app.sidecars);
  const counts = FlagFilter.counts(browser.photos.map((p) => sidecars.rating(p.id)));
  return (
    <div className="rbv-bar rbv-row" style={{ height: 44, justifyContent: 'flex-end' }}>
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
