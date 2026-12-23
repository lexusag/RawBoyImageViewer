import type { ReactNode } from 'react';
import type { ViewerCommand } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { RatingControl } from '../culling/RatingControl.tsx';
import { useObserved } from '../Observable.ts';
import { Keys, useSetting } from '../settings.ts';
import { Icon, type IconName } from '../theme/Icon.tsx';
import { PanelHead } from './PanelHead.tsx';

const file = (kind: 'export' | 'clipboard' | 'copyTo' | 'moveTo'): ViewerCommand => ({ kind: 'file', action: { kind } });

/** Left edge: what can be done with the photo, each with its key. */
export function ActionPanel() {
  const app = useObserved(useApp().app);
  const viewer = useObserved(app.viewer);
  const culling = useObserved(app.culling);
  const [autoAdvance, setAutoAdvance] = useSetting<boolean>(app.hosts.settings, Keys.autoAdvance, true);
  const { isFit } = viewer.zoom;
  return (
    <>
      <PanelHead edge="left"><span className="rbv-title">Actions</span></PanelHead>
      <div className="rbv-panel-body rbv-fill">
        <Section title="Cull">
          <RatingControl
            rating={culling.rating(viewer.current?.id ?? '')} onStars={(stars) => viewer.handle({ kind: 'setStars', stars })}
            onFlag={(flag) => viewer.handle({ kind: 'toggleFlag', flag })}
          />
          <Action icon="unflag" title="Unflag" shortcut="U" command={{ kind: 'unflag' }} />
          <Action icon={autoAdvance ? 'check' : 'checkOff'} title="Next photo after rating" onClick={() => setAutoAdvance(!autoAdvance)} />
          <Action icon="undo" title="Undo" shortcut="Ctrl+Z" disabled={!culling.canUndo} command={{ kind: 'undo' }} />
        </Section>
        <Section title="View">
          <Action icon={isFit ? 'zoomIn' : 'shrink'} title={isFit ? 'Zoom to 1:1' : 'Fit to screen'} shortcut="Z" command={{ kind: 'toggleZoom' }} />
          {app.canFillScreen && (
            <Action
              icon={app.fillsScreen ? 'window' : 'fill'} title={app.fillsScreen ? 'Show in a window' : 'Fill the screen'} shortcut="F"
              command={{ kind: 'toggleFullScreen' }}
            />
          )}
          <Action icon="warning" title={viewer.showClipping ? 'Hide clipping' : 'Show clipping'} shortcut="J" command={{ kind: 'toggleClipping' }} />
          {viewer.canDevelop && (
            <Action
              icon={viewer.realPreview ? 'check' : 'checkOff'} title="Develop raws (real preview)" shortcut="R"
              disabled={viewer.current?.type !== 'raw'} command={{ kind: 'toggleRealPreview' }}
            />
          )}
          <Action icon="play" title="Slideshow" shortcut="S" command={{ kind: 'toggleSlideshow' }} />
          <Action icon="compare" title="Compare with the next" command={{ kind: 'compare' }} />
          <Action icon="eyeOff" title="Hide panels" shortcut="Tab" command={{ kind: 'toggleChrome' }} />
        </Section>
        <Section title="Go to">
          <Action icon="first" title="First photo" shortcut="Home" command={{ kind: 'first' }} />
          <Action icon="last" title="Last photo" shortcut="End" command={{ kind: 'last' }} />
        </Section>
        <Section title="Transform">
          <Action icon="crop" title="Crop" shortcut="C" command={{ kind: 'crop' }} />
          <Action icon="rotateLeft" title="Rotate left" shortcut="[" command={{ kind: 'rotate', clockwise: false }} />
          <Action icon="rotateRight" title="Rotate right" shortcut="]" command={{ kind: 'rotate', clockwise: true }} />
        </Section>
        {app.actions.canSendToRawBoy && (
          <Section title="RawBoy"><Action icon="preview" title="Edit in RawBoy Pro" shortcut="E" command={{ kind: 'openInEditor' }} /></Section>
        )}
        {(app.canReveal || app.canRecycle || app.actions.canExport) && (
          <Section title="Files">
            {app.actions.canExport && <Action icon="export" title="Export…" shortcut="Ctrl+Shift+E" command={file('export')} />}
            <Action icon="picture" title="Copy the picture" shortcut="Ctrl+C" onClick={() => viewer.copyPicture()} />
            {app.actions.canCopy && <Action icon="copy" title="Copy the file" shortcut="Ctrl+Alt+C" command={file('clipboard')} />}
            {app.actions.canPlace && app.hosts.shell?.can.pickFolder && (
              <>
                <Action icon="copyTo" title="Copy to a folder…" command={file('copyTo')} />
                <Action icon="moveTo" title="Move to a folder…" command={file('moveTo')} />
              </>
            )}
            {app.canReveal && <Action icon="folder" title="Show in File Explorer" command={{ kind: 'revealFile' }} />}
            {app.canRecycle && <Action icon="bin" title="Move to Recycle Bin" shortcut="Del" command={{ kind: 'moveToTrash' }} />}
          </Section>
        )}
        <Section title="Viewer">
          <Action icon="help" title="Keys and gestures" shortcut="F1" onClick={() => app.showHelp()} />
          <Action icon="close" title="Close the viewer" shortcut="Esc" command={{ kind: 'close' }} />
        </Section>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="rbv-heading">{title}</h2>{children}</section>;
}

/** Sends [command] to the viewer, or does what [onClick] says. */
function Action({ icon, title, shortcut, disabled, command, onClick }: {
  icon: IconName; title: string; shortcut?: string; disabled?: boolean; command?: ViewerCommand; onClick?: () => void;
}) {
  const { viewer } = useApp().app;
  return (
    <button type="button" className="rbv-action" disabled={disabled} onClick={onClick ?? (() => command && viewer.handle(command))}>
      <Icon name={icon} size={17} /><span>{title}</span>{shortcut && <kbd>{shortcut}</kbd>}
    </button>
  );
}
