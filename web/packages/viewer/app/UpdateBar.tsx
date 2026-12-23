import { useObserved } from '../src/ui/Observable.ts';
import { Button } from '../src/ui/theme/controls.tsx';
import type { Updates } from './Updates.ts';

export function UpdateBar({ updates }: { updates: Updates }) {
  const { line } = useObserved(updates);
  if (!line) return null;
  return (
    <div className="rbv-root update" role="status">
      <span>{line.text}</span>
      {line.action !== null && <Button primary onClick={() => void updates.install()}>{line.action}</Button>}
      {!line.isBusy && <Button onClick={() => updates.close()}>{line.action === null ? 'Close' : 'Later'}</Button>}
    </div>
  );
}
