import { useEffect, useMemo, useState } from 'react';
import type { FileHost } from '../../host/index.ts';
import { PhotoMetadata } from '../../imaging/index.ts';
import { FileSource, RenameItem, RenamePlan, RenameReplace, RenameTemplate, SelectionSummary } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import type { BrowsePhoto } from '../browser/FolderScanner.ts';
import { eachOf } from '../eachOf.ts';
import { Keys, savedJson, setting } from '../settings.ts';
import { Button, Checkbox, Segmented, TextField } from '../theme/controls.tsx';
import { Dialog, Field } from '../theme/Dialog.tsx';
import { PresetPicker, withPreset } from '../theme/PresetPicker.tsx';

const { counted } = SelectionSummary;

/** A named template, where its numbering starts, and its find and replace. */
interface RenamePreset {
  readonly name: string;
  readonly template: string;
  readonly start: number;
  readonly replace?: RenameReplace;
}

const isPreset = (p: Partial<RenamePreset> | null): p is RenamePreset =>
  typeof p?.name === 'string' && typeof p.template === 'string' && typeof p.start === 'number';
const sameReplace = (a: RenameReplace, b: RenameReplace) => JSON.stringify({ ...RenameReplace.none, ...a }) === JSON.stringify({ ...RenameReplace.none, ...b });

/** Camera, lens and ISO by photo, from the headers of the files that are here. */
async function readFacts(files: FileHost, photos: readonly BrowsePhoto[]): Promise<Map<string, PhotoMetadata>> {
  const facts = new Map<string, PhotoMetadata>();
  await eachOf(photos.filter((photo) => !photo.onlineOnly && photo.type !== 'video'), async ({ id, path, size, type }) => {
    const source = new FileSource(size ?? 0, (at, length) => files.readRange(path, at, length));
    const read = await PhotoMetadata.read(source, type === 'raw').catch(() => null);
    if (read) facts.set(id, read);
  });
  return facts;
}

/** New names for photos: typed for one, from a template for several, with all of them listed before anything happens. */
export function RenameDialog({ photos, existing, onClose }: { photos: readonly BrowsePhoto[]; existing: readonly string[]; onClose: () => void }) {
  const { app } = useApp();
  const { settings, files } = app.hosts;
  const [only] = photos;
  const isOne = photos.length === 1;
  const [template, setTemplate] = useState(() => (isOne ? only.group.stem : setting(settings, Keys.renameTemplate, '{date}_###')));
  const [start, setStart] = useState(() => String(setting(settings, Keys.renameStart, 1)));
  const [replace, setReplace] = useState(RenameReplace.none);
  const [presets, setPresets] = useState(() => {
    const saved = savedJson(settings, Keys.renamePresets);
    return Array.isArray(saved) ? saved.filter(isPreset) : [];
  });
  /** One photo: only a name to type, unless the keywords are asked for. */
  const [usesKeywords, setUsesKeywords] = useState(!isOne);
  const [facts, setFacts] = useState<Map<string, PhotoMetadata> | null>(null);
  useEffect(() => {
    let gone = false;
    void readFacts(files, photos).then((read) => gone || setFacts(read));
    return () => {
      gone = true;
    };
  }, [files, photos]);

  const first = Math.max(0, Number.parseInt(start, 10) || 0);
  const items = useMemo(() => {
    const folder = files.paths.name(files.paths.parent(only.path)!);
    return RenamePlan.make({
      photos: photos.map(({ id, group, date }) => {
        const { camera, lens, iso } = facts?.get(id) ?? {};
        return { group, context: { fileName: id, camera, lens, iso: Number(iso?.replace(/\D/g, '')) || null, date, folder } };
      }),
      template, start: first, existing, literal: !usesKeywords, replace,
    });
  }, [photos, facts, template, first, existing, usesKeywords, replace]);
  const isReading = usesKeywords && facts === null;
  const error = RenameReplace.error(replace);
  const conflicts = items.flatMap(({ status }) => (status.kind === 'conflict' ? [status.reason] : []));

  const summary = () => {
    if (error !== null) return `${error}: ${replace.find}`;
    if (conflicts.length > 0) return `${counted(conflicts.length, 'photo')} can’t be renamed: ${conflicts[0]}. Nothing is renamed over another file.`;
    const others = only.group.companions.length + only.group.sidecars.length;
    if (!usesKeywords) return others === 0 ? '' : `Its JPEG and sidecars (${others}) are renamed with it.`;
    if (isReading) return 'Reading camera, lens and ISO…';
    const changing = items.filter((item) => item.status.kind === 'ok').length;
    return changing === 0 ? 'Nothing would change.' : `${counted(changing, 'photo')} will be renamed.`;
  };
  const keep = (all: RenamePreset[]) => {
    setPresets(all);
    settings.set(Keys.renamePresets, JSON.stringify(all));
  };

  return (
    <Dialog
      title={isOne ? `Rename “${only.id}”` : `Rename ${photos.length} photos`} width={600} action="Rename"
      isReady={!isReading && error === null && RenamePlan.canApply(items)} onCancel={onClose}
      onAction={() => {
        if (!isOne) {
          settings.set(Keys.renameTemplate, template);
          settings.set(Keys.renameStart, first);
        }
        onClose();
        void app.actions.applyRename(items);
      }}
      footer={<span role="status" className={error !== null || conflicts.length > 0 ? 'rbv-reject' : undefined}>{summary()}</span>}
    >
      {usesKeywords && (
        <PresetPicker
          names={presets.map((p) => p.name)}
          current={presets.find((p) => p.template === template && p.start === first && sameReplace(p.replace ?? RenameReplace.none, replace))?.name}
          onPick={(name) => {
            const preset = presets.find((p) => p.name === name)!;
            setTemplate(preset.template);
            setStart(String(preset.start));
            setReplace({ ...RenameReplace.none, ...preset.replace });
          }}
          onSave={(name) => keep(withPreset(presets, { name, template, start: first, ...(RenameReplace.isActive(replace) && { replace }) }))}
          onDelete={(name) => keep(presets.filter((p) => p.name !== name))}
        />
      )}
      <Field label="Name">
        <TextField label="Name" value={template} isFocused onChange={setTemplate} />
        {!usesKeywords && <span className="rbv-label">{only.id.slice(only.group.stem.length)}</span>}
      </Field>
      <Field label="Find">
        <TextField label="Find" placeholder="Text to find (optional)" value={replace.find} onChange={(find) => setReplace({ ...replace, find })} />
      </Field>
      {RenameReplace.isActive(replace) && (
        <>
          <Field label="Replace">
            <TextField
              label="Replace" placeholder={replace.regex ? 'Replacement, $1 for a group' : 'Replacement'} value={replace.replace}
              onChange={(text) => setReplace({ ...replace, replace: text })}
            />
          </Field>
          <Field label="">
            <Checkbox label="Regex" checked={replace.regex} onChange={(regex) => setReplace({ ...replace, regex })} />
            <Checkbox label="Match case" checked={replace.caseSensitive} onChange={(caseSensitive) => setReplace({ ...replace, caseSensitive })} />
            {usesKeywords && (
              <Segmented
                label="In" options={[['original', 'Original name'], ['result', 'New name']]} value={replace.target}
                onChange={(target) => setReplace({ ...replace, target })}
              />
            )}
          </Field>
        </>
      )}
      {isOne && (
        <Field label="">
          <Button onClick={() => setUsesKeywords(!usesKeywords)}>{usesKeywords ? 'Just type a name' : 'Use keywords and numbers…'}</Button>
        </Field>
      )}
      {!isOne && (
        <Field label="Number from">
          <TextField label="Number from" value={start} width={70} onChange={setStart} />
          <span className="rbv-label">first photo’s number, in the order shown</span>
        </Field>
      )}
      {usesKeywords && (
        <>
          <div className="rbv-keywords">
            {RenameTemplate.keywords.map(({ token, text }) => <Button key={token} title={text} onClick={() => setTemplate(template + token)}>{token}</Button>)}
          </div>
          <p className="rbv-label">
            # is a counter: # = 1, ## = 01, ### = 001. Click a keyword to add it. The extension stays, and a photo’s JPEG and sidecars are renamed
            with it.
          </p>
        </>
      )}
      {(usesKeywords || RenameReplace.isActive(replace)) && <NewNames items={items} />}
    </Dialog>
  );
}

function NewNames({ items }: { items: readonly RenameItem[] }) {
  return (
    <ul className="rbv-new-names" aria-label="New names" tabIndex={0}>
      {items.map((item) => (
        <li key={item.id}>
          <span className="rbv-ellipsis" title={item.id}>{item.id}</span>
          <span aria-hidden="true">→</span>
          {item.status.kind === 'ok' && <b className="rbv-ellipsis" title={RenameItem.newMain(item)}>{RenameItem.newMain(item)}</b>}
          {item.status.kind === 'unchanged' && <span>unchanged</span>}
          {item.status.kind === 'conflict' && <span className="rbv-reject rbv-ellipsis" title={item.status.reason}>{item.status.reason}</span>}
          {item.files.length > 1 && <span title="Its JPEG and sidecars, renamed with it">+{item.files.length - 1}</span>}
        </li>
      ))}
    </ul>
  );
}
