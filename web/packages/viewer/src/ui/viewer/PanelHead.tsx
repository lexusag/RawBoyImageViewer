import type { ReactNode } from 'react';
import type { PanelEdge } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { IconButton } from '../theme/controls.tsx';

/** A panel's first line, with the pin that keeps it open. */
export function PanelHead({ edge, children }: { edge: PanelEdge; children: ReactNode }) {
  const { viewer } = useApp().app;
  const isPinned = useObserved(viewer.panels).pinned.has(edge);
  return (
    <div className="rbv-panel-head">
      <div className="rbv-fill rbv-row rbv-tight">{children}</div>
      <IconButton
        icon="pin" on={isPinned} filled={isPinned} onClick={() => viewer.handle({ kind: 'togglePin', edge })}
        label={isPinned ? 'Unpin: show only when the pointer is at the edge' : 'Pin: keep showing, beside the photo'}
      />
    </div>
  );
}
