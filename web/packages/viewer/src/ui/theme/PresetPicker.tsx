import { useState } from 'react';
import { Button, TextField } from './controls.tsx';
import { Field } from './Dialog.tsx';

/** Named choices of a dialog: take one, keep the ones on screen under a name, or delete the one that is taken. */
export function PresetPicker({ names, current, onPick, onSave, onDelete }: {
  names: readonly string[];
  /** The preset that says what is on screen, if any does. */
  current: string | undefined;
  onPick: (name: string) => void; onSave: (name: string) => void; onDelete: (name: string) => void;
}) {
  /** Null while no name is being typed. */
  const [name, setName] = useState<string | null>(null);
  const save = () => {
    const typed = name?.trim();
    if (!typed) return;
    onSave(typed);
    setName(null);
  };
  return (
    <Field label="Preset">
      <select className="rbv-select" aria-label="Preset" value={current ?? ''} onChange={(e) => onPick(e.target.value)}>
        <option value="" disabled>None</option>
        {names.map((n) => <option key={n}>{n}</option>)}
      </select>
      {name === null ? (
        <>
          {current === undefined && <Button onClick={() => setName('')}>Save as preset…</Button>}
          {current !== undefined && <Button onClick={() => onDelete(current)}>Delete preset</Button>}
        </>
      ) : (
        <>
          <TextField label="Preset name" value={name} isFocused width={160} onChange={setName} onEnter={save} />
          <Button disabled={name.trim() === ''} onClick={save}>Save</Button>
        </>
      )}
    </Field>
  );
}

/** [presets] with [preset] in the place of the one with its name, or at the end. */
export const withPreset = <T extends { readonly name: string }>(presets: readonly T[], preset: T): T[] =>
  (presets.some((p) => p.name === preset.name) ? presets.map((p) => (p.name === preset.name ? preset : p)) : [...presets, preset]);
