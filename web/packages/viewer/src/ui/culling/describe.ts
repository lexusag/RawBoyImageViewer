import type { Rating } from '../../kit/index.ts';

/** "★★★", "★★ · Pick", "Rejected", or "" when unrated. */
export function ratingText({ stars, flag }: Rating): string {
  if (flag === 'reject') return 'Rejected';
  return ['★'.repeat(stars), flag === 'pick' ? 'Pick' : ''].filter(Boolean).join(' · ');
}

/** "4 stars, picked" for screen readers. */
export function spokenRating({ stars, flag }: Rating): string {
  const parts = stars > 0 ? [`${stars} star${stars === 1 ? '' : 's'}`] : [];
  if (flag !== null) parts.push(flag === 'pick' ? 'picked' : 'rejected');
  return parts.join(', ');
}
