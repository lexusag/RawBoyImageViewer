import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext.ts';
import type { RecycleQuestion } from '../AppModel.ts';
import { useObserved } from '../Observable.ts';
import { Button } from '../theme/controls.tsx';

/** Asks before photos go to the Recycle Bin, or says why they couldn't, over everything else; the keys rest meanwhile. */
export function RecycleDialog() {
  const { question } = useObserved(useApp().app);
  return question && <Dialog key={question.title} question={question} />;
}

function Dialog({ question: { title, detail, action, canSkip, answer } }: { question: RecycleQuestion }) {
  const element = useRef<HTMLDialogElement>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  useLayoutEffect(() => {
    const dialog = element.current!;
    const before = document.activeElement;
    dialog.showModal();
    // Enter does it, as in File Explorer.
    dialog.querySelector<HTMLElement>('.rbv-primary')!.focus();
    return () => {
      dialog.close();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={element} className="rbv-dialog" aria-labelledby="rbv-question" onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        answer(null);
      }}
    >
      <div id="rbv-question" className="rbv-title">{title}</div>
      <p>{detail}</p>
      {canSkip && (
        <label className="rbv-setting">
          <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />Don’t ask again for photos
        </label>
      )}
      <div className="rbv-row" style={{ justifyContent: 'flex-end' }}>
        {action !== null && <Button onClick={() => answer(null)}>Cancel</Button>}
        <Button primary onClick={() => answer(action === null ? null : { dontAskAgain })}>{action ?? 'Close'}</Button>
      </div>
    </dialog>
  );
}
