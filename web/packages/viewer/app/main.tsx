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
    };
    void shell.setMenu([
      {
        label: '&File',
        items: [
          { id: 'open', label: '&Open Folder…', keys: 'Ctrl+O' }, { separator: true },
          { id: 'settings', label: '&Settings…', keys: 'Ctrl+,' },
        ],
      },
    ], (id) => commands[id]?.());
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
