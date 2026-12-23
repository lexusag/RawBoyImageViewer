import { useState } from 'react';
import { TextField } from '../theme/controls.tsx';
import { Dialog } from '../theme/Dialog.tsx';
import { refusedName, type NameQuestion } from './FileActions.ts';

/** Asks for a folder's name. */
export function NameDialog({ question: { title, action, value, taken, done }, onClose }: { question: NameQuestion; onClose: () => void }) {
  const [name, setName] = useState(value);
  const refused = refusedName(name, taken);
  return (
    <Dialog
      title={title} action={action} isReady={refused === null} footer={<span role="alert">{name !== '' && refused}</span>} onCancel={onClose}
      onAction={() => {
        onClose();
        done(name.trim());
      }}
    ><TextField label="Name" value={name} isFocused onChange={setName} /></Dialog>
  );
}
