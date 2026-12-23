import { check } from '@tauri-apps/plugin-updater';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalStorageSettings } from '../src/host/index.ts';
import { SharedBuffers, TauriCrashReports, TauriFileHost, TauriPictures, TauriShellHost } from '../src/host-tauri/index.ts';
import { AppModel, BrowserRoot, CrashBoundary, CrashReport, SettingsPanel } from '../src/ui/index.ts';
import { Licences } from './Licences.tsx';
import { RawBoyDesktop } from './RawBoyDesktop.ts';
import { UpdateBar } from './UpdateBar.tsx';
import { Updates } from './Updates.ts';

/** The release's, set by the installer's build; empty in any other. */
declare const RAWBOY_VERSION: string;
const version = `RawBoy Viewer ${RAWBOY_VERSION || '(test build)'}`;

const crashes = new TauriCrashReports();
crashes.catchErrors();
const shell = new TauriShellHost();
const files = new TauriFileHost();
const handOff = new RawBoyDesktop();
const app = new AppModel({
  files, pictures: new TauriPictures(new SharedBuffers()), settings: new LocalStorageSettings(), shell, handOff, crashes, version,
});
// Only an installer's build knows where updates are.
const updates = new Updates(() => (RAWBOY_VERSION ? check() : Promise.resolve(null)), () => app.saveBeforeQuit());

/** WebView2's own keys (find, print, reload…), which would act on the page instead of the photos. */
const WEB_KEYS = /^(F3|F5|F7|Ctrl\+(Shift\+)?Key[FGPR])$/;

function Viewer() {
  const [panel, setPanel] = useState<'settings' | 'licences' | null>(null);
  const [showsReport, setShowsReport] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const commands: Record<string, () => void> = {
      open: () => void app.chooseFolder(), settings: () => setPanel('settings'),
      newFolder: () => void app.actions.newFolder(), rename: () => void app.actions.rename(), export: () => app.actions.export(),
      collage: () => app.actions.collage(), undo: () => void app.undo(), copy: () => void app.actions.copy(), paste: () => void app.actions.paste(),
      selectAll: () => app.browser.selectAll(), help: () => app.showHelp(), licences: () => setPanel('licences'),
      crashes: () => setShowsReport(true),
      updates: () => void updates.look(true),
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
      {
        label: '&Help',
        items: [
          { id: 'help', label: '&Keys and Gestures', keys: 'F1' }, { separator: true },
          { id: 'updates', label: 'Check for &Updates…' }, { id: 'crashes', label: '&Crash Report…' },
          { id: 'licences', label: '&Licences' }, { separator: true },
          { id: 'version', label: version, enabled: false },
        ],
      },
    ], (id) => app.isAsking || commands[id]?.());
  }, []);
  // Set again with the browser's own keys, which come first: Ctrl+F goes to its search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.code === 'Comma') setPanel('settings');
      else if (!WEB_KEYS.test(`${e.ctrlKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`)) return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);

  return (
    <>
      <BrowserRoot app={app} isActive={!panel && !showsReport} />
      <UpdateBar updates={updates} />
      <CrashReport
        crashes={crashes} appName="RawBoy Viewer" reveal={(path) => files.reveal(path)}
        isOpen={showsReport} onOpen={() => setShowsReport(true)} onClose={() => setShowsReport(false)}
      />
      {panel && (
        <dialog
          ref={dialog} className={panel} aria-label={panel === 'settings' ? 'Settings' : 'Licences'} onClose={() => setPanel(null)}
          onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        >{panel === 'settings' ? <SettingsPanel app={app} /> : <Licences />}</dialog>
      )}
    </>
  );
}

// It may be installed, or removed, while this app is open.
const lookForRawBoy = () => void handOff.look();
lookForRawBoy();
window.addEventListener('focus', lookForRawBoy);
void updates.look(false);
createRoot(document.getElementById('root')!).render(<CrashBoundary crashes={crashes}><Viewer /></CrashBoundary>);
// A file or folder the app was started with comes first.
shell.onOpenPaths(([path]) => path !== undefined && void app.open(path));
await app.openLastFolderIfWanted();
