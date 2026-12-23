import type { ReactNode } from 'react';
import { CropRect } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { dateText, sizeText } from '../browser/describe.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { dimensions } from '../browser/PreviewPane.tsx';
import { useObserved } from '../Observable.ts';
import { PanelHead } from './PanelHead.tsx';

/** Right edge: the photo's details. The camera's own and the histogram join with W4.7. */
export function InfoPanel() {
  const { app } = useApp();
  const viewer = useObserved(app.viewer);
  const { current: photo, shown, photos, index, realPreview } = viewer;
  const { paths } = app.hosts.files;
  const size = shown?.photo.id === photo?.id ? (viewer.full ?? shown?.preview)?.fullSize : undefined;
  const isCropped = shown !== null && !CropRect.isFull(shown.crop);
  const cropped = viewer.shownSize;
  return (
    <>
      <PanelHead edge="right"><span className="rbv-title">Details</span></PanelHead>
      <div className="rbv-panel-body rbv-fill">
        {photo && (
          <>
            <Facts title="File">
              <Fact label="Name" isLong>{photo.id}</Fact>
              <Fact label="Kind">{kindDetail(photo)}</Fact>
              <Fact label="Folder" isLong>{paths.parent(photo.path)}</Fact>
              <Fact label="Position">{index + 1} of {photos.length}</Fact>
              <Fact label="File size">{sizeText(photo)}</Fact>
              <Fact label="Taken">{photo.date && dateText(photo.date)}</Fact>
              <Fact label="Modified">{photo.modified !== null && new Date(photo.modified).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</Fact>
            </Facts>
            <Facts title="Image">
              <Fact label="Size">{size && dimensions(size)}</Fact>
              <Fact label="Cropped">{isCropped && cropped && dimensions(cropped)}</Fact>
              {photo.type === 'raw' && <Fact label="Shown from">{realPreview ? 'The raw, developed (R)' : 'The camera’s embedded JPEG'}</Fact>}
            </Facts>
            <Facts title="Sidecars">
              <Fact label="XMP">{photo.group.sidecars.length > 0 ? photo.group.sidecars.join('\n') : 'None'}</Fact>
            </Facts>
          </>
        )}
      </div>
    </>
  );
}

function Facts({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="rbv-heading">{title}</h2><dl style={{ margin: 0 }}>{children}</dl></section>;
}

/** A label and its value: beside it, or under it when [isLong]; nothing without one. */
function Fact({ label, isLong = false, children }: { label: string; isLong?: boolean; children: ReactNode }) {
  if (children === undefined || children === null || children === false || children === '') return null;
  return <div className={`rbv-fact${isLong ? ' rbv-stacked' : ''}`}><dt>{label}</dt><dd style={{ whiteSpace: 'pre-line' }}>{children}</dd></div>;
}

/** "RAW (RAF) + JPG" */
function kindDetail({ id, type, group }: BrowsePhoto): string {
  const extension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toUpperCase();
  return [type === 'raw' ? `RAW (${extension(id)})` : extension(id), ...group.companions.map(extension)].join(' + ');
}
