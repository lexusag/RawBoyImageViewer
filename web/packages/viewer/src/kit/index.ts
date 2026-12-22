// The photo logic of the Mac Viewer's `RawBoyBrowseKit`, module for module and with its tests. Pure: nothing here may
// use the DOM, React, Node or a host (`tsconfig.kit.json` checks it).
export { BytesSource, FileSource, type ByteSource } from './ByteSource.ts';
export { CaptureDate } from './CaptureDate.ts';
export { CropRect } from './CropMath.ts';
export { DevelopEdits, DevelopGeometry } from './DevelopEdits.ts';
export { EmbeddedPreviews, type Box, type Candidate, type EmbeddedPreview } from './EmbeddedPreview.ts';
export { ExifFormat } from './ExifFormat.ts';
export { Orientation } from './Orientation.ts';
export { PhotoFileType } from './PhotoFileType.ts';
export { PhotoGroups, type PhotoGroup } from './PhotoGroups.ts';
export { PhotoOrder, PhotoSort, type Dated, type Selection } from './PhotoOrder.ts';
export { FlagFilter, Rating, type Flag } from './Rating.ts';
export { RecentFolders, type SamePath } from './RecentFolders.ts';
export { SelectionSummary } from './SelectionSummary.ts';
export { NotASidecarError, PhotoSidecar, XmpSidecar } from './XmpSidecar.ts';
