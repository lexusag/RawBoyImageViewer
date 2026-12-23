import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button, IconButton } from '../theme/controls.tsx';
import type { ExportJob } from './ExportJob.ts';

/** How far the export is, and what came of it, until it is closed or another one starts. */
export function ExportBar() {
  const { exporting } = useObserved(useApp().app.actions);
  return exporting && <Line job={exporting} />;
}

function Line({ job }: { job: ExportJob }) {
  const { app } = useApp();
  const { text, isRunning, place, saved, failed, total } = useObserved(job);
  return (
    <div className="rbv-bar rbv-row" style={{ minHeight: 44 }}>
      {isRunning && <progress className="rbv-progress" aria-label="Export" value={total === 0 ? undefined : (saved.length + failed.length) / total} />}
      <span className="rbv-ellipsis rbv-fill" role="status" title={text}>{text}</span>
      {isRunning && <Button onClick={() => job.stop()}>Stop</Button>}
      {!isRunning && place !== null && app.canReveal && (
        <Button onClick={() => void app.hosts.files.reveal(place).catch(() => {})}>Show in File Explorer</Button>
      )}
      {!isRunning && <IconButton icon="close" size={12} label="Close" onClick={() => app.actions.closeExport()} />}
    </div>
  );
}
