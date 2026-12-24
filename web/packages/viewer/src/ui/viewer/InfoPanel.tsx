import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { imageHistogram, PhotoMetadata } from '../../imaging/index.ts';
import { CropRect, FileSource, type ByteSource } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { sizeText } from '../browser/describe.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { dimensions } from '../browser/PreviewPane.tsx';
import { RatingControl } from '../culling/RatingControl.tsx';
import { useObserved } from '../Observable.ts';
import { Button } from '../theme/controls.tsx';
import { AllMetadata } from './AllMetadata.tsx';
import { HistogramView } from './HistogramView.tsx';
import { PanelHead } from './PanelHead.tsx';

/** Right edge: the photo's histogram, rating and details. */
export function InfoPanel() {
  const { app } = useApp();
  const viewer = useObserved(app.viewer);
  const { current: photo, shown } = viewer;
  // Kept while the next photo loads, as the picture is.
  const histogram = useMemo(() => shown && imageHistogram(shown.preview), [shown?.preview]);
  // Reading a file that is only in the cloud downloads it: not before the picture did.
  const isHere = photo !== null && (!photo.onlineOnly || shown?.photo.id === photo.id);
  const metadata = usePhotoFile(isHere ? photo : null, PhotoMetadata.read);
  const rating = useObserved(app.culling).rating(photo?.id ?? '');
  return (
    <>
      <PanelHead edge="right"><span className="rbv-title">Details</span></PanelHead>
      <div className="rbv-panel-body rbv-fill">
        {photo && (
          <>
            <HistogramView histogram={histogram} isActive={viewer.showClipping} onClick={() => viewer.handle({ kind: 'toggleClipping' })} />
            <RatingControl
              rating={rating} onStars={(stars) => viewer.handle({ kind: 'setStars', stars })} onFlag={(flag) => viewer.handle({ kind: 'toggleFlag', flag })}
            />
            {metadata && <Exposure metadata={metadata} />}
            <FileFacts photo={photo} />
            <ImageFacts photo={photo} metadata={metadata} />
            {metadata && <PlaceAndCredits metadata={metadata} />}
            <Sidecars photo={photo} />
            <AllMetadata photo={isHere ? photo : null} />
          </>
        )}
      </div>
    </>
  );
}

function Exposure({ metadata: m }: { metadata: PhotoMetadata }) {
  const summary = PhotoMetadata.exposureSummary(m);
  const more = [m.bias, m.focalLength].filter(Boolean).join('  ·  ');
  return (
    <>
      {summary && <div className="rbv-exposure">{summary}</div>}
      {more && <div className="rbv-exposure rbv-label">{more}</div>}
      {(m.camera || m.taken) && (
        <Facts title="Camera">
          <Fact label="Camera">{m.camera}</Fact>
          {/* Adapted and manual lenses tell the camera nothing. */}
          <Fact label="Lens">{m.lens ?? 'Not recorded (manual or adapted lens)'}</Fact>
          <Fact label="Taken">{m.taken?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</Fact>
          <Fact label="Serial number">{m.serialNumber}</Fact>
        </Facts>
      )}
      {(summary || m.program || m.metering || m.flash) && (
        <Facts title="Exposure">
          <Fact label="Shutter">{m.shutter}</Fact>
          <Fact label="Aperture">{m.aperture}</Fact>
          <Fact label="ISO">{m.iso?.replace(/^ISO /, '')}</Fact>
          <Fact label="Compensation">{m.bias}</Fact>
          <Fact label="Focal length">{m.focalLength}</Fact>
          <Fact label="Mode">{m.program}</Fact>
          <Fact label="Metering">{m.metering}</Fact>
          <Fact label="Flash">{m.flash}</Fact>
          <Fact label="White balance">{m.whiteBalance}</Fact>
        </Facts>
      )}
    </>
  );
}

function FileFacts({ photo }: { photo: BrowsePhoto }) {
  const { app: { hosts: { files }, viewer: { index, photos } } } = useApp();
  return (
    <Facts title="File">
      <Fact label="Name" isLong>{photo.id}</Fact>
      <Fact label="Kind">{kindDetail(photo)}</Fact>
      <Fact label="Folder" isLong>{files.paths.parent(photo.path)}</Fact>
      <Fact label="Position">{index + 1} of {photos.length}</Fact>
      <Fact label="File size">{sizeText(photo)}</Fact>
      <Fact label="Modified">{photo.modified !== null && new Date(photo.modified).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</Fact>
    </Facts>
  );
}

/** With camera previews on ([isWanted] false), a raw is developed when it holds no picture that is large enough. */
const shownFromRaw = (isWanted: boolean) => (isWanted ? 'The raw, developed (R)' : 'The raw, developed: its embedded picture is missing or too small');

function ImageFacts({ photo, metadata }: { photo: BrowsePhoto; metadata: PhotoMetadata | null }) {
  const { viewer } = useApp().app;
  const { shown, shownSize } = viewer;
  const image = shown?.photo.id === photo.id ? (viewer.full ?? shown.preview) : undefined;
  const size = image?.fullSize;
  const isCropped = shown !== null && !CropRect.isFull(shown.crop);
  return (
    <Facts title="Image">
      <Fact label="Size">{size && dimensions(size)}</Fact>
      <Fact label="Cropped">{isCropped && shownSize && dimensions(shownSize)}</Fact>
      {photo.type === 'raw' && image && <Fact label="Shown from">{image.isDeveloped ? shownFromRaw(viewer.realPreview) : 'The camera’s embedded picture'}</Fact>}
      <Fact label="Colour profile">{metadata?.colourProfile}</Fact>
      <Fact label="Bit depth">{metadata?.bitDepth && `${metadata.bitDepth} bits per channel`}</Fact>
    </Facts>
  );
}

function PlaceAndCredits({ metadata: { coordinates, latitude, longitude, altitude, artist, copyright, software } }: { metadata: PhotoMetadata }) {
  const { shell } = useApp().app.hosts;
  const map = `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}`;
  return (
    <>
      {coordinates && (
        <Facts title="Location">
          <Fact label="Coordinates">{coordinates}</Fact>
          <Fact label="Altitude">{altitude}</Fact>
          {shell && <div className="rbv-fact"><Button onClick={() => void shell.openExternal(map).catch(() => {})}>Show on a map</Button></div>}
        </Facts>
      )}
      {(artist || copyright || software) && (
        <Facts title="Credits">
          <Fact label="Artist">{artist}</Fact>
          <Fact label="Copyright">{copyright}</Fact>
          <Fact label="Software">{software}</Fact>
        </Facts>
      )}
    </>
  );
}

function Sidecars({ photo: { id, group } }: { photo: BrowsePhoto }) {
  const sidecars = useObserved(useApp().app.culling).sidecarsOf(id);
  return (
    <Facts title="Sidecars">
      {sidecars.length > 0
        ? <Fact label="XMP">{sidecars.join('\n')}</Fact>
        : <Fact label="None yet">A rating creates {group.stem}.xmp next to the photo.</Fact>}
    </Facts>
  );
}

/**
 * What [read] finds in [photo]'s file; what was found last until then, and null when it can't be read. Null for no photo.
 * Photos that keys fly past aren't read.
 */
export function usePhotoFile<T>(photo: BrowsePhoto | null, read: (source: ByteSource, isRaw: boolean) => Promise<T>): T | null {
  const { files } = useApp().app.hosts;
  const [found, setFound] = useState<T | null>(null);
  const { path, size, modified, type } = photo ?? {};
  useEffect(() => {
    if (path === undefined) return setFound(null);
    let isWanted = true;
    const show = (value: T | null) => isWanted && setFound(value);
    const timer = setTimeout(async () => {
      try {
        const bytes = size ?? (await files.stat(path)).size ?? 0;
        show(await read(new FileSource(bytes, (at, length) => files.readRange(path, at, length)), type === 'raw'));
      } catch {
        show(null);
      }
    }, 40);
    return () => {
      isWanted = false;
      clearTimeout(timer);
    };
  }, [files, path, size, modified, type, read]);
  return found;
}

export function Facts({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="rbv-heading">{title}</h2><dl style={{ margin: 0 }}>{children}</dl></section>;
}

/** A label and its value: beside it, or under it when [isLong]; nothing without one. */
export function Fact({ label, isLong = false, children }: { label: string; isLong?: boolean; children: ReactNode }) {
  if (children === undefined || children === null || children === false || children === '') return null;
  return <div className={`rbv-fact${isLong ? ' rbv-stacked' : ''}`}><dt>{label}</dt><dd style={{ whiteSpace: 'pre-line' }}>{children}</dd></div>;
}

/** "RAW (RAF) + JPG" */
function kindDetail({ id, type, group }: BrowsePhoto): string {
  const extension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toUpperCase();
  return [type === 'raw' ? `RAW (${extension(id)})` : extension(id), ...group.companions.map(extension)].join(' + ');
}
