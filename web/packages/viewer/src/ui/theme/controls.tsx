import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { clamp } from '../../kit/Geometry.ts';
import type { Range } from '../browser/layout.ts';
import { Icon, type IconName } from './Icon.tsx';

export function Button({ primary = false, title, disabled, onClick, children }: {
  /** The one main thing to do in its area: amber. */
  primary?: boolean; title?: string; disabled?: boolean; onClick: () => void; children: ReactNode;
}) {
  return (
    <button type="button" title={title} disabled={disabled} className={`rbv-button${primary ? ' rbv-primary' : ''}`} onClick={onClick}>{children}</button>
  );
}

/** A line of text to type. */
export function TextField({ label, value, placeholder, isFocused = false, width, onChange, onEnter }: {
  label: string; value: string; placeholder?: string;
  /** Has the focus, and its text selected, when it appears. */
  isFocused?: boolean; width?: number; onChange: (value: string) => void;
  /** Enter here does this, and not what the dialog is for. */
  onEnter?: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isFocused) field.current!.select();
  }, []);
  return (
    <input
      ref={field} type="text" className="rbv-field-text" aria-label={label} placeholder={placeholder ?? label} spellCheck={false} style={{ width }}
      data-rbv-first={isFocused || undefined} value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !onEnter) return;
        e.preventDefault();
        onEnter();
      }}
    />
  );
}

/** A tick with what it means. */
export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="rbv-check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>
  );
}

/** An icon, amber while its option is [on]; without that it only does something. */
export function IconButton({ icon, label, on, filled, size, disabled, onClick }: {
  icon: IconName; label: string; on?: boolean; filled?: boolean; size?: number; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="rbv-icon-button" title={label} aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick}>
      <Icon name={icon} filled={filled} size={size} />
    </button>
  );
}

/** RawBoy's segmented control: a graphite track, the chosen segment amber. */
export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void;
}) {
  // As radio buttons do: Tab goes to the chosen one, arrows choose.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const at = (options.findIndex(([option]) => option === value) + step + options.length) % options.length;
    onChange(options[at][0]);
    (e.currentTarget.children[at] as HTMLElement).focus();
  };
  return (
    <div className="rbv-segmented" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map(([option, title]) => (
        <button key={option} type="button" role="radio" aria-checked={option === value} tabIndex={option === value ? 0 : -1} onClick={() => onChange(option)}>{title}</button>
      ))}
    </div>
  );
}

/**
 * The line between two panes or columns, dragged to resize one of them: the one on its left with [growsRight], else the one on
 * its right.
 */
export function ResizeHandle({ label, width, range, growsRight = false, scale, onResize }: {
  label: string; width: number; range: Range; growsRight?: boolean;
  /** Interface size: the pointer moves in the page's pixels. */
  scale: number; onResize: (width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const by = (from: number, distance: number) => onResize(clamp(from + (growsRight ? distance : -distance), ...range));
  const end = () => {
    start.current = null;
    setDragging(false);
  };
  return (
    <div
      className="rbv-divider" role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(width)}
      aria-valuemin={Math.round(range[0])} aria-valuemax={Math.round(range[1])} tabIndex={0} data-dragging={dragging}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width: clamp(width, ...range) };
        setDragging(true);
      }}
      onPointerMove={(e) => start.current && by(start.current.width, (e.clientX - start.current.x) / scale)}
      onPointerUp={end}
      onLostPointerCapture={end}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (step === undefined) return;
        e.preventDefault(); // the grid's keys leave it alone then
        by(width, step);
      }}
    />
  );
}
