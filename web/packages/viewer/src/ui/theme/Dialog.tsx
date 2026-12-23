import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './controls.tsx';

/**
 * A window over everything else. Enter does its [action], as in File Explorer, and Esc cancels; the screens' keys rest
 * meanwhile. Without an action there is only something to read.
 */
export function Dialog({ title, width, action, isReady = true, onAction, onCancel, footer, children }: {
  title: string; width?: number; action: string | null;
  /** What is chosen makes sense, so the action can go ahead. */
  isReady?: boolean;
  onAction: () => void; onCancel: () => void;
  /** Beside the buttons. */
  footer?: ReactNode; children?: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = element.current!;
    const before = document.activeElement;
    dialog.showModal();
    const first = dialog.querySelector<HTMLElement>('[data-rbv-first]') ?? dialog.querySelector<HTMLElement>('.rbv-primary');
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
    return () => {
      dialog.close();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={element} className="rbv-dialog" aria-label={title} style={{ width }}
      onKeyDown={(e) => {
        const isOwn = e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement;
        if (e.key === 'Enter' && !isOwn && !e.defaultPrevented) {
          e.preventDefault();
          if (isReady) onAction();
        }
        // The app still keeps the web view's own keys away.
        if (!e.ctrlKey && !/^F\d/.test(e.code)) e.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <div className="rbv-title">{title}</div>
      {children}
      <div className="rbv-row rbv-dialog-end">
        <div className="rbv-label rbv-fill">{footer}</div>
        {action !== null && <Button onClick={onCancel}>Cancel</Button>}
        <Button primary disabled={!isReady} onClick={onAction}>{action ?? 'Close'}</Button>
      </div>
    </dialog>
  );
}

/** A line of a dialog: what it is about, and what is chosen. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rbv-field" role="group" aria-label={label || undefined}><span className="rbv-label">{label}</span><div>{children}</div></div>;
}
