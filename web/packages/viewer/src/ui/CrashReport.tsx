import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import type { CrashReports } from '../host/CrashReports.ts';
import { Button } from './theme/controls.tsx';
import { Dialog } from './theme/Dialog.tsx';
import { installStyles } from './theme/styles.ts';

/**
 * Tells once after [appName] stopped by itself, and shows the report while [isOpen] (the Help menu). For any page of an app:
 * it lies over the whole window.
 */
export function CrashReport({ crashes, appName, isOpen, onOpen, onClose, reveal }: {
  crashes: CrashReports; appName: string; isOpen: boolean; onOpen: () => void; onClose: () => void;
  /** Shows a file in its folder. */
  reveal: (path: string) => Promise<void>;
}) {
  useLayoutEffect(installStyles, []);
  const [isNews, setNews] = useState(false);
  useEffect(() => {
    void crashes.unseen().then((what) => setNews(what !== null), () => {});
  }, [crashes]);
  const seen = () => {
    setNews(false);
    void crashes.markSeen().catch(() => {});
  };
  return (
    <>
      {isNews && !isOpen && (
        <div className="rbv-root rbv-notice" role="status">
          <span>{appName} stopped unexpectedly and started again. Your edits are saved beside the photos.</span>
          <Button onClick={() => { seen(); onOpen(); }}>Show Report</Button>
          <Button onClick={seen}>Close</Button>
        </div>
      )}
      {isOpen && <div className="rbv-root rbv-over"><Report {...{ crashes, reveal, onClose }} /></div>}
    </>
  );
}

function Report({ crashes, reveal, onClose }: { crashes: CrashReports; reveal: (path: string) => Promise<void>; onClose: () => void }) {
  const [report, setReport] = useState<{ path: string; text: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isCopied, setCopied] = useState(false);
  const failed = (e: unknown) => setProblem(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    void crashes.report().then(setReport, failed);
  }, [crashes]);
  return (
    <Dialog
      title="Crash Report" width={760} action={null} onAction={onClose} onCancel={onClose}
      footer={report && (
        <span className="rbv-row rbv-tight">
          <Button onClick={() => void navigator.clipboard.writeText(report.text).then(() => setCopied(true), failed)}>{isCopied ? 'Copied' : 'Copy Text'}</Button>
          <Button onClick={() => void reveal(report.path).catch(failed)}>Show File in Explorer</Button>
        </span>
      )}
    >
      <p className="rbv-label">
        Nothing is sent by itself. The report has the last errors and steps, this computer’s version of Windows and names of photos; no pictures.
      </p>
      {problem !== null && <p role="alert">{problem}</p>}
      <pre className="rbv-report" tabIndex={0}>{report?.text ?? 'Collecting…'}</pre>
    </Dialog>
  );
}

/** Around an app's page: when drawing it fails, says so in place of an empty window, and offers to start the page again. */
export class CrashBoundary extends Component<{ crashes: CrashReports; children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override componentDidCatch(error: unknown, { componentStack }: { componentStack?: string | null }) {
    this.props.crashes.error('The page couldn’t be drawn', `${error instanceof Error ? error.stack : String(error)}\nIn:${componentStack ?? ''}`);
  }

  override render() {
    if (!this.state.hasFailed) return this.props.children;
    installStyles();
    return (
      <div className="rbv-root rbv-failed" role="alert">
        <div className="rbv-title">Something went wrong</div>
        <p>Your edits are saved beside the photos. What happened is in Help › Crash Report.</p>
        <Button primary onClick={() => location.reload()}>Start Again</Button>
      </div>
    );
  }
}
