import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalStorageSettings } from '../src/host/index.ts';
import { SharedBuffers, TauriFileHost, TauriPictures, TauriShellHost } from '../src/host-tauri/index.ts';
import { AppModel, BrowserRoot, SettingsPanel } from '../src/ui/index.ts';

const shell = new TauriShellHost();
const app = new AppModel({
  files: new TauriFileHost(), pictures: new TauriPictures(new SharedBuffers()), settings: new LocalStorageSettings(), shell,
});

/** WebView2's own keys (find, print, reload…), which would act on the page instead of the photos. */
const WEB_KEYS = /^(F3|F5|F7|Ctrl\+(Shift\+)?Key[FGPR])$/;

function Viewer() {
  const [showsSettings, setShowsSettings] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const commands: Record<string, () => void> = {
      open: () => void app.chooseFolder(), settings: () => setShowsSettings(true),
      newFolder: () => void app.actions.newFolder(), rename: () => void app.actions.rename(), export: () => app.actions.export(),
      collage: () => app.actions.collage(), undo: () => void app.undo(), copy: () => void app.actions.copy(), paste: () => void app.actions.paste(),
      selectAll: () => app.browser.selectAll(),
    };
    void shell.setMenu([
      {
        label: '&File',
        items: [
          { id: 'open', label: '&Open Folder…', keys: 'Ctrl+O' }, { id: 'newFolder', label: '&New Folder…', keys: 'Ctrl+Shift+N' },
          { separator: true },
          { id: 'rename', label: '&Rename…', keys: 'F2' }, { id: 'export', label: '&Export…', keys: 'Ctrl+Shift+E' },
          { id: 'collage', label: '&Collage…', keys: 'Ctrl+Shift+K' }, { separator: true },
          { id: 'settings', label: '&Settings…', keys: 'Ctrl+,' },
        ],
      },
      {
        label: '&Edit',
        items: [
          { id: 'undo', label: '&Undo', keys: 'Ctrl+Z' }, { separator: true },
          { id: 'copy', label: '&Copy', keys: 'Ctrl+C' }, { id: 'paste', label: '&Paste', keys: 'Ctrl+V' },
          { id: 'selectAll', label: 'Select &All', keys: 'Ctrl+A' },
        ],
      },
    ], (id) => app.isAsking || commands[id]?.());
  }, []);
  // Set again with the browser's own keys, which come first: Ctrl+F goes to its search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.code === 'Comma') setShowsSettings(true);
      else if (!WEB_KEYS.test(`${e.ctrlKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`)) return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showsSettings]);
  useEffect(() => {
    if (showsSettings) dialog.current?.showModal();
  }, [showsSettings]);

  return (
    <>
      <BrowserRoot app={app} isActive={!showsSettings} />
      {showsSettings && (
        <dialog
          ref={dialog} className="settings" aria-label="Settings" onClose={() => setShowsSettings(false)}
          onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        ><SettingsPanel app={app} /></dialog>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Viewer />);
// A file or folder the app was started with comes first.
shell.onOpenPaths(([path]) => path !== undefined && void app.open(path));
await app.openLastFolderIfWanted();
