import type { Flag, Rating } from '../../kit/index.ts';
import { Icon, type IconName } from '../theme/Icon.tsx';

/**
 * Stars 1 to 5, Pick and Reject as buttons, the current rating filled. Clicking the stars a photo has clears them, as the same
 * key does. [compact] leaves out the flags' names.
 */
export function RatingControl({ rating, compact = false, disabled = false, onStars, onFlag }: {
  rating: Rating; compact?: boolean; disabled?: boolean; onStars: (stars: number) => void; onFlag: (flag: Flag) => void;
}) {
  const flag = (value: Flag, icon: IconName, title: string, key: string) => (
    <button
      type="button" className="rbv-flag" data-flag={value} aria-label={title} aria-pressed={rating.flag === value} disabled={disabled}
      title={`${title} (${key}); again to unflag`} onClick={() => onFlag(value)}
    >
      <Icon name={icon} size={12} filled={value === 'pick'} />{!compact && title}
    </button>
  );
  return (
    // The keys stay the photo's: Space would press the button again.
    <div className={`rbv-rating${compact ? ' rbv-compact' : ''}`} role="group" aria-label="Rating" onMouseDown={(e) => e.preventDefault()}>
      {[1, 2, 3, 4, 5].map((n) => {
        const name = `${n} star${n === 1 ? '' : 's'}`;
        const isLit = n <= rating.stars;
        return (
          <button
            key={n} type="button" className="rbv-star" data-lit={isLit} aria-label={name} aria-pressed={n === rating.stars} title={`${name} (${n})`}
            disabled={disabled} onClick={() => onStars(n)}
          ><Icon name="star" size={compact ? 14 : 16} filled={isLit} /></button>
        );
      })}
      <span className="rbv-rule" />
      {flag('pick', 'flag', 'Pick', 'P')}
      {flag('reject', 'close', 'Reject', 'X')}
    </div>
  );
}
