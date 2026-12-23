import type { ReactNode } from 'react';
import type { ViewerCommand } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Icon, type IconName } from '../theme/Icon.tsx';
import { PanelHead } from './PanelHead.tsx';

/** Left edge: what can be done with the photo, each with its key. Rating, turning and the files' actions join with W4.8 to W4.10. */
export function ActionPanel() {
  const { app } = useApp();
  const viewer = useObserved(app.viewer);
  const { isFit } = viewer.zoom;
  return (
    <>
      <PanelHead edge="left"><span className="rbv-title">Actions</span></PanelHead>
      <div className="rbv-panel-body rbv-fill">
        <Section title="View">
          <Action icon={isFit ? 'zoomIn' : 'shrink'} title={isFit ? 'Zoom to 1:1' : 'Fit to screen'} shortcut="Z" command={{ kind: 'toggleZoom' }} />
          {viewer.canFillScreen && (
            <Action
              icon={viewer.fillsScreen ? 'window' : 'fill'} title={viewer.fillsScreen ? 'Show in a window' : 'Fill the screen'} shortcut="F"
              command={{ kind: 'toggleFullScreen' }}
            />
          )}
          {viewer.canDevelop && (
            <Action
              icon={viewer.realPreview ? 'check' : 'checkOff'} title="Develop raws (real preview)" shortcut="R" command={{ kind: 'toggleRealPreview' }}
            />
          )}
          <Action icon="eyeOff" title="Hide panels" shortcut="Tab" command={{ kind: 'toggleChrome' }} />
        </Section>
        <Section title="Go to">
          <Action icon="first" title="First photo" shortcut="Home" command={{ kind: 'first' }} />
          <Action icon="last" title="Last photo" shortcut="End" command={{ kind: 'last' }} />
        </Section>
        {app.hosts.files.can.reveal && (
          <Section title="Files"><Action icon="folder" title="Show in File Explorer" command={{ kind: 'revealFile' }} /></Section>
        )}
        <Section title="Viewer"><Action icon="close" title="Close the viewer" shortcut="Esc" command={{ kind: 'close' }} /></Section>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="rbv-heading">{title}</h2>{children}</section>;
}

function Action({ icon, title, shortcut, command }: { icon: IconName; title: string; shortcut?: string; command: ViewerCommand }) {
  const { viewer } = useApp().app;
  return (
    <button type="button" className="rbv-action" onClick={() => viewer.handle(command)}>
      <Icon name={icon} size={17} /><span>{title}</span>{shortcut && <kbd>{shortcut}</kbd>}
    </button>
  );
}
