import type { ViewerCommand } from '../../kit/index.ts';

const COMMANDS: Record<string, ViewerCommand> = {
  ArrowRight: { kind: 'next' }, ArrowDown: { kind: 'next' }, Space: { kind: 'next' }, PageDown: { kind: 'next' },
  ArrowLeft: { kind: 'previous' }, ArrowUp: { kind: 'previous' }, Backspace: { kind: 'previous' }, PageUp: { kind: 'previous' },
  Home: { kind: 'first' }, End: { kind: 'last' },
  KeyZ: { kind: 'toggleZoom' },
  Equal: { kind: 'zoomIn' }, NumpadAdd: { kind: 'zoomIn' }, Minus: { kind: 'zoomOut' }, NumpadSubtract: { kind: 'zoomOut' },
  Escape: { kind: 'dismiss' }, KeyG: { kind: 'close' }, Enter: { kind: 'close' }, NumpadEnter: { kind: 'close' },
  KeyF: { kind: 'toggleFullScreen' }, F11: { kind: 'toggleFullScreen' },
  KeyI: { kind: 'togglePanel', edge: 'right' }, KeyM: { kind: 'togglePanel', edge: 'left' }, KeyB: { kind: 'togglePanel', edge: 'top' },
  Tab: { kind: 'toggleChrome' },
  KeyJ: { kind: 'toggleClipping' }, KeyR: { kind: 'toggleRealPreview' }, KeyS: { kind: 'toggleSlideshow' }, KeyC: { kind: 'crop' },
  KeyP: { kind: 'toggleFlag', flag: 'pick' }, KeyX: { kind: 'toggleFlag', flag: 'reject' }, KeyU: { kind: 'unflag' },
  BracketLeft: { kind: 'rotate', clockwise: false }, BracketRight: { kind: 'rotate', clockwise: true },
  Delete: { kind: 'moveToTrash' }, KeyE: { kind: 'openInEditor' },
  ...Object.fromEntries([0, 1, 2, 3, 4, 5].flatMap((stars) => [`Digit${stars}`, `Numpad${stars}`].map((code) => [code, { kind: 'setStars', stars } as const]))),
};

const WITH_CTRL: Record<string, ViewerCommand> = { KeyZ: { kind: 'undo' }, Backspace: { kind: 'moveToTrash' } };

/** Who hears of the keys. */
export interface KeyTarget {
  handle(command: ViewerCommand): void;
  /** Enter means something else now; true when it did that. */
  enter?(): boolean;
}

/** What goes on while its key is held; the rest happens once, or holding Esc would go on in the browser. */
const REPEATS = new Set<ViewerCommand['kind']>(['next', 'previous', 'zoomIn', 'zoomOut']);

/**
 * Does what a key does in the viewer or in Compare, by its place on the keyboard, so other layouts work; false when it isn't one of the
 * viewer's.
 */
export function viewerKey(viewer: KeyTarget, { code, ctrlKey, metaKey, altKey, repeat }: KeyboardEvent): boolean {
  const command = altKey ? undefined : (ctrlKey || metaKey ? WITH_CTRL : COMMANDS)[code];
  if (!command) return false;
  const isEnter = code === 'Enter' || code === 'NumpadEnter';
  if (isEnter && viewer.enter?.()) return true;
  if (!repeat || REPEATS.has(command.kind)) viewer.handle(command);
  return true;
}
