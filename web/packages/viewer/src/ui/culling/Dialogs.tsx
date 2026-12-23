import { useApp } from '../AppContext.ts';
import type { AppDialog } from './FileActions.ts';
import { HelpDialog } from '../help/HelpDialog.tsx';
import { useObserved } from '../Observable.ts';
import { CollageDialog } from './CollageDialog.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { NameDialog } from './NameDialog.tsx';
import { RenameDialog } from './RenameDialog.tsx';

/** The window that something is chosen in now. */
export function Dialogs() {
  const app = useObserved(useApp().app);
  const { dialog } = app;
  return dialog && <Shown dialog={dialog} onClose={() => app.show(null)} />;
}

function Shown({ dialog, onClose }: { dialog: AppDialog; onClose: () => void }) {
  switch (dialog.kind) {
    case 'export': return <ExportDialog request={dialog.request} onClose={onClose} />;
    case 'rename': return <RenameDialog photos={dialog.photos} existing={dialog.existing} onClose={onClose} />;
    case 'collage': return <CollageDialog photos={dialog.photos} folder={dialog.folder} onClose={onClose} />;
    case 'help': return <HelpDialog onClose={onClose} />;
    case 'name': return <NameDialog question={dialog.question} onClose={onClose} />;
  }
}
