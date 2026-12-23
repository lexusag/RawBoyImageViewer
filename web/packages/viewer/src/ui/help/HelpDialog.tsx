import { useApp } from '../AppContext.ts';
import { Dialog } from '../theme/Dialog.tsx';
import { helpSections } from './HelpContent.ts';

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const { app } = useApp();
  const { version, handOff, help = [] } = app.hosts;
  const sections = [...help, ...helpSections({
    canDevelop: app.viewer.canDevelop, canSendToRawBoy: handOff?.isAvailable === true, canFillScreen: app.canFillScreen,
  })];
  return (
    <Dialog title="Keys and gestures" width={680} action={null} footer={version} onAction={onClose} onCancel={onClose}>
      <div className="rbv-label">Letters work by key position, so they work on any keyboard layout.</div>
      <div className="rbv-help" data-rbv-first tabIndex={0} role="group" aria-label="Keys and gestures">
        {sections.map(({ title, items }) => (
          <section key={title} aria-label={title}>
            <h2 className="rbv-heading">{title}</h2>
            <dl>{items.map(({ keys, text }) => <div key={keys}><dt>{keys}</dt><dd>{text}</dd></div>)}</dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
