import { useState } from 'react';
import { useApp } from '../AppContext.ts';
import type { RecycleQuestion } from '../AppModel.ts';
import { useObserved } from '../Observable.ts';
import { Checkbox } from '../theme/controls.tsx';
import { Dialog } from '../theme/Dialog.tsx';

/** Asks before photos go to the Recycle Bin, or says why they couldn't, over everything else. */
export function RecycleDialog() {
  const { question } = useObserved(useApp().app);
  return question && <Question key={question.title} question={question} />;
}

function Question({ question: { title, detail, action, canSkip, answer } }: { question: RecycleQuestion }) {
  const [dontAskAgain, setDontAskAgain] = useState(false);
  return (
    <Dialog title={title} action={action} onAction={() => answer(action === null ? null : { dontAskAgain })} onCancel={() => answer(null)}>
      <p>{detail}</p>
      {canSkip && <Checkbox label="Don’t ask again for photos" checked={dontAskAgain} onChange={setDontAskAgain} />}
    </Dialog>
  );
}
