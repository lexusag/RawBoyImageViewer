import { useEffect, useState } from 'react';
import type { Rating } from '../../kit/index.ts';
import type { Thumbnail } from '../../imaging/index.ts';
import { useApp } from '../AppContext.ts';
import { Icon } from '../theme/Icon.tsx';
import type { BrowsePhoto } from './FolderScanner.ts';

/** What a photo's sidecars say, for whoever draws it: plain values, so a cell is only drawn again when they change. */
export interface PhotoLooks {
  rating: Rating;
  orientation?: number;
  crop?: { left: number; top: number; right: number; bottom: number };
}

/** The thumbnail of [photo], once it is there; asked for only while the component is on screen. */
export function PhotoThumbnail({ photo, orientation, crop }: { photo: BrowsePhoto } & Omit<PhotoLooks, 'rating'>) {
  const { thumbnails } = useApp().app;
  const { path, size, modified, onlineOnly } = photo;
  const source = { path, size, modified, onlineOnly, orientation, crop };
  const [found, setFound] = useState<{ path: string; thumbnail: Thumbnail | null } | null>(null);
  const cut = crop && Object.values(crop).join();
  useEffect(() => {
    const gone = new AbortController();
    const show = () => void thumbnails.thumbnail(source, gone.signal).then((thumbnail) => {
      if (!gone.signal.aborted) setFound({ path, thumbnail });
    });
    // Dragging the scroll bar through thousands of photos: only those that stay a moment are worth a trip to the host.
    const wait = thumbnails.cached(source) ? 0 : 60;
    const timer = setTimeout(show, wait);
    return () => {
      clearTimeout(timer);
      gone.abort();
    };
    // `source` is these, in an object that is new each time.
  }, [thumbnails, path, size, modified, onlineOnly, orientation, cut]);

  const thumbnail = found?.path === path ? found.thumbnail : thumbnails.cached(source);
  if (thumbnail) return <img src={thumbnail.url} alt="" draggable={false} decoding="async" />;
  if (onlineOnly) return <span title="Only in the cloud: opening it downloads it"><Icon name="cloud" size={22} /></span>;
  return null;
}

/** "★★★", a pick flag, or a reject cross. */
export function RatingBadge({ rating: { stars, flag } }: { rating: Rating }) {
  if (stars === 0 && flag === null) return null;
  if (flag === 'reject') return <span className="rbv-badge rbv-reject"><Icon name="close" size={10} /></span>;
  return (
    <span className="rbv-badge rbv-stars">
      {'★'.repeat(stars)}
      {flag === 'pick' && <Icon name="flag" size={9} filled />}
    </span>
  );
}

/** "4 stars, picked" for screen readers. */
export function spokenRating({ stars, flag }: Rating): string {
  const parts = stars > 0 ? [`${stars} star${stars === 1 ? '' : 's'}`] : [];
  if (flag !== null) parts.push(flag === 'pick' ? 'picked' : 'rejected');
  return parts.join(', ');
}
