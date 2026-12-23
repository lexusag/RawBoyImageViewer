import { useState } from 'react';
import { ExportOptions, type ExportCrop } from '../../imaging/index.ts';
import { SelectionSummary } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { setting, Keys } from '../settings.ts';
import { Button, Checkbox, TextField } from '../theme/controls.tsx';
import { Dialog, Field } from '../theme/Dialog.tsx';
import { PresetPicker, withPreset } from '../theme/PresetPicker.tsx';
import { ExportDestination, ExportSettings, type ExportPreset, type ExportRequest } from './ExportPlan.ts';

const { counted } = SelectionSummary;
const CUSTOM = 'custom';
const NEW_FOLDER = 'new';
const CHOOSE = 'choose';

/** Whether [a] and [b] make the same files. */
const isSame = (a: ExportOptions, b: ExportOptions) =>
  JSON.stringify(ExportOptions.from({ ...a, replaceOriginals: false })) === JSON.stringify(ExportOptions.from({ ...b, replaceOriginals: false }));

/** How to export: size, crop, quality, names and where to. */
export function ExportDialog({ request, onClose }: { request: ExportRequest; onClose: () => void }) {
  const { app } = useApp();
  const { settings, files, shell } = app.hosts;
  const [options, setOptions] = useState(() => ({ ...ExportSettings.options(settings), crop: null, replaceOriginals: false } as ExportOptions));
  const [to, setTo] = useState(() => ExportSettings.destination(settings));
  const [presets, setPresets] = useState(() => ExportSettings.presets(settings));
  const isListed = (edge: number | null) => (ExportOptions.sizes as readonly (number | null)[]).includes(edge);
  /** The typed long edge, null while one of the list is chosen. */
  const [custom, setCustom] = useState(() => (isListed(options.longEdge) ? null : String(options.longEdge)));
  /** The typed name of a new subfolder. */
  const [newFolder, setNewFolder] = useState<string | null>(null);

  const change = (some: Partial<ExportOptions>) => setOptions({ ...options, ...some });
  const keep = (all: ExportPreset[]) => {
    setPresets(all);
    ExportSettings.setPresets(settings, all);
  };
  const current = presets.find((p) => isSame(p.options, options) && p.destination === ExportDestination.text(to))?.name;
  const { photos, folders } = request;
  const title = `Export ${folders.length === 0
    ? photos.length === 1 ? photos[0].photo.id : counted(photos.length, 'photo')
    : [...(photos.length > 0 ? [counted(photos.length, 'photo')] : []), folders.length === 1 ? `the folder “${files.paths.name(folders[0])}”` : `${folders.length} folders`].join(' and ')}`;
  const isEdgeRight = custom === null || ExportOptions.parseLongEdge(custom) !== null;
  const isFolderRight = newFolder === null || ExportDestination.folderName(newFolder) !== null;

  const start = async () => {
    const chosen = { ...options, longEdge: custom === null ? options.longEdge : ExportOptions.parseLongEdge(custom) };
    const place = newFolder === null ? to : ExportDestination.from(`sub:${newFolder}`);
    if (chosen.replaceOriginals && !(await app.ask({
      title: 'Replace the original files?',
      detail: 'JPEGs in the photos’ folder are replaced by their exported versions where the names are the same. The old ones go to the Recycle Bin, '
        + 'where the drive has one. Raws are never replaced.',
      action: 'Export and Replace', canSkip: false,
    }))) return;
    ExportSettings.remember(settings, chosen, place);
    if (custom !== null) settings.set(Keys.exportCustomLongEdge, chosen.longEdge!);
    onClose();
    void app.actions.startExport(request, chosen, place);
  };

  return (
    <Dialog
      title={title} width={560} action="Export" isReady={isEdgeRight && isFolderRight} onAction={() => void start()} onCancel={onClose}
      footer="JPEG, sRGB. Saved in the background."
    >
      <PresetPicker
        names={presets.map((p) => p.name)} current={current}
        onPick={(name) => {
          const preset = presets.find((p) => p.name === name)!;
          setOptions({ ...preset.options, replaceOriginals: options.replaceOriginals });
          setCustom(isListed(preset.options.longEdge) ? null : String(preset.options.longEdge));
          setTo(ExportDestination.from(preset.destination));
          setNewFolder(null);
        }}
        onSave={(name) => keep(withPreset(presets, {
          name, options: { ...options, longEdge: custom === null ? options.longEdge : ExportOptions.parseLongEdge(custom) ?? options.longEdge },
          destination: ExportDestination.text(newFolder === null ? to : ExportDestination.from(`sub:${newFolder}`)),
        }))}
        onDelete={(name) => keep(presets.filter((p) => p.name !== name))}
      />
      <Field label="Long edge">
        <select
          className="rbv-select" aria-label="Long edge" value={custom === null ? String(options.longEdge) : CUSTOM}
          onChange={({ target: { value } }) => {
            if (value === CUSTOM) return setCustom(String(setting(settings, Keys.exportCustomLongEdge, 2560)));
            setCustom(null);
            change({ longEdge: value === 'null' ? null : Number(value) });
          }}
        >
          {ExportOptions.sizes.map((edge) => <option key={edge} value={String(edge)}>{edge === null ? 'Full size' : `${edge} px`}</option>)}
          <option value={CUSTOM}>Custom</option>
        </select>
        {custom !== null && (
          <>
            <TextField label="Pixels" value={custom} width={80} onChange={setCustom} />
            <span className={isEdgeRight ? 'rbv-label' : 'rbv-label rbv-reject'}>px, {ExportOptions.longEdgeRange.join(' to ')}</span>
          </>
        )}
      </Field>
      <Field label="Short edge">
        <select
          className="rbv-select" aria-label="Short edge" value={String(options.shortEdge)}
          onChange={(e) => change({ shortEdge: e.target.value === 'null' ? null : Number(e.target.value) })}
        >
          <option value="null">Free</option>
          {[...new Set([ExportOptions.instagramShortEdge, options.shortEdge ?? ExportOptions.instagramShortEdge])].map((edge) => <option key={edge} value={edge}>{edge} px</option>)}
        </select>
        <Button
          title="1440 px on the short edge, cropped to 3:4"
          onClick={() => {
            setCustom(null);
            setOptions(ExportOptions.instagram(options));
          }}
        >Instagram</Button>
      </Field>
      <Field label="Crop">
        <select
          className="rbv-select" aria-label="Crop" value={options.crop ?? ''} onChange={(e) => change({ crop: (e.target.value || null) as ExportCrop | null })}
        >
          <option value="">As it is</option>
          {ExportOptions.crops.map((crop) => <option key={crop}>{crop}</option>)}
        </select>
        <span className="rbv-label">from the middle, for this export only</span>
      </Field>
      <Field label="Quality">
        <input
          type="range" className="rbv-slider" aria-label="Quality" min={60} max={100} value={Math.round(options.quality * 100)}
          onChange={(e) => change({ quality: e.target.valueAsNumber / 100 })}
        />
        <span className="rbv-label">{Math.round(options.quality * 100)}</span>
      </Field>
      <Field label="Add to name">
        <TextField
          label="Add to name" placeholder="_web" value={options.nameSuffix} width={120} onChange={(text) => change({ nameSuffix: ExportOptions.suffix(text) })}
        />
      </Field>
      <Field label="Save to">
        <select
          className="rbv-select" aria-label="Save to" value={newFolder !== null ? NEW_FOLDER : ExportDestination.text(to)}
          onChange={({ target: { value } }) => {
            setNewFolder(value === NEW_FOLDER ? 'Export' : null);
            if (value !== CHOOSE) return value === NEW_FOLDER ? undefined : setTo(ExportDestination.from(value));
            void shell?.pickSaveFolder().then((path) => path !== null && setTo({ kind: 'path', path }), () => {});
          }}
        >
          <option value="same">Same folder</option>
          {[...new Set([...app.browser.subfolders.map(files.paths.name), ...(to.kind === 'sub' ? [to.name] : [])])]
            .map((name) => <option key={name} value={`sub:${name}`}>Subfolder {name}</option>)}
          <option value={NEW_FOLDER}>New subfolder…</option>
          {to.kind === 'path' && <option value={ExportDestination.text(to)}>{to.path}</option>}
          {shell?.can.pickFolder && <option value={CHOOSE}>Choose a folder…</option>}
        </select>
        {newFolder !== null && <TextField label="Folder name" value={newFolder} width={160} onChange={setNewFolder} />}
      </Field>
      <Field label="">
        <div className="rbv-column">
          <Checkbox label="Leave the GPS position out" checked={options.removeLocation} onChange={(removeLocation) => change({ removeLocation })} />
          <Checkbox label="Replace files of the same name in another folder" checked={options.replaceExisting} onChange={(replaceExisting) => change({ replaceExisting })} />
          <Checkbox
            label="Replace files of the same name in the photos’ folder" checked={options.replaceOriginals} onChange={(replaceOriginals) => change({ replaceOriginals })}
          />
        </div>
      </Field>
    </Dialog>
  );
}
