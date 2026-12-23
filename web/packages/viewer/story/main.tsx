import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalStorageSettings, type SettingsStore } from '../src/host/index.ts';
import { BrowserPictures } from '../src/imaging/index.ts';
import { AppModel, BrowserRoot, SettingsPanel } from '../src/ui/index.ts';
import { Button, IconButton, Segmented } from '../src/ui/theme/controls.tsx';
import { Icon } from '../src/ui/theme/Icon.tsx';
import { FakeShell } from '../test/ui/FakeShell.ts';
import { storyDisk } from './disk.ts';

/** The controls on their own; `#controls`. */
function Controls({ app }: { app: AppModel }) {
  const [order, setOrder] = useState<'date' | 'name'>('date');
  const [on, setOn] = useState(true);
  return (
    <>
      <SettingsPanel app={app} />
      <div className="rbv-root rbv-settings">
        <div className="rbv-setting">
          <Button primary onClick={() => {}}>Open…</Button>
          <Button onClick={() => {}}>Choose…</Button>
          <Segmented label="Order" options={[['date', 'Shoot date'], ['name', 'Name']]} value={order} onChange={setOrder} />
          <IconButton icon="star" label="Favourite" on={on} filled={on} onClick={() => setOn(!on)} />
          <Icon name="folder" />
        </div>
      </div>
    </>
  );
}

const disk = await storyDisk();
const settings: SettingsStore = new LocalStorageSettings('story.');
const shell = new FakeShell();
shell.apps = [{ id: 'editor', name: 'Photo Editor' }, { id: 'paint', name: 'Paint' }];
shell.picked = 'C:\\Users\\Me\\Pictures\\Empty';
const app = new AppModel({ files: disk, pictures: new BrowserPictures(disk), settings, shell });
Object.assign(window, { app, disk, shell });
createRoot(document.getElementById('root')!).render(location.hash === '#controls' ? <Controls app={app} /> : <BrowserRoot app={app} />);
await app.openLastFolderIfWanted();
