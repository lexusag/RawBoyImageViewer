import { Histogram } from '../../kit/index.ts';

const WIDTH = 256;
const HEIGHT = 84;

/**
 * The photo's red, green and blue levels, with the share of crushed shadows (left) and clipped highlights (right). A click
 * shows those pixels on the photo. RawBoy's histogram: the same channel colours, which add up where they overlap.
 */
export function HistogramView({ histogram, isActive, onClick }: {
  histogram: Histogram | null;
  /** The clipping warning is on: marked by the amber border. */
  isActive: boolean; onClick: () => void;
}) {
  const { shadows = 0, highlights = 0 } = histogram ?? {};
  const share = (name: string, value: number) => `${name} clipped ${Histogram.percent(value)}`;
  return (
    <button
      type="button" className="rbv-histogram" aria-pressed={isActive} onClick={onClick}
      title={isActive ? 'Hide clipping (J)' : 'Show clipped highlights red and crushed shadows blue (J)'}
      aria-label={['Histogram', histogram && share('shadows', shadows), histogram && share('highlights', highlights)].filter(Boolean).join(', ')}
    >
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {histogram && (['red', 'green', 'blue'] as const).map((channel) => (
          <path key={channel} className={`rbv-${channel}`} d={area(histogram[channel], histogram.peak)} />
        ))}
      </svg>
      <ClippedShare kind="shadows" share={shadows} />
      <ClippedShare kind="highlights" share={highlights} />
    </button>
  );
}

/** A dot, in colour once enough is clipped, with the share next to it. */
function ClippedShare({ kind, share }: { kind: 'shadows' | 'highlights'; share: number }) {
  const isClipped = share > Histogram.clipShown;
  return <span className="rbv-clipped" data-kind={kind} data-on={isClipped}>{isClipped && Histogram.percent(share)}</span>;
}

/** One channel as a filled area; levels above [peak] (the clipped ones at the ends) run off the top. */
function area(levels: Uint32Array, peak: number): string {
  const step = WIDTH / (levels.length - 1);
  const points = Array.from(levels, (n, i) => `L${(i * step).toFixed(1)} ${(HEIGHT * (1 - Math.min(1, n / peak))).toFixed(1)}`);
  return `M0 ${HEIGHT}${points.join('')}L${WIDTH} ${HEIGHT}Z`;
}
