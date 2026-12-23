import type { AppModel } from '../AppModel.ts';

/**
 * What a key does in the browser, by the key's place on the keyboard, so other layouts work; false when it isn't one of ours.
 * [columns] is how far Up and Down go.
 */
export function browserKey(app: AppModel, { code, ctrlKey, metaKey, altKey, shiftKey, repeat }: KeyboardEvent, columns: number): boolean {
  const { browser } = app;
  if (altKey || shiftKey) return false;
  if (ctrlKey || metaKey) {
    if (code === 'KeyA') browser.selectAll();
    else if (code === 'ArrowUp') void browser.goUp();
    else if (code === 'KeyO' && app.hosts.shell?.can.pickFolder) void app.chooseFolder();
    else return false;
    return true;
  }
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[code];
  if (step !== undefined) browser.move(step);
  // Still held since the viewer closed, or opening it.
  else if (repeat && code !== 'Backspace') return true;
  else if (code === 'Escape') browser.clearSelection();
  else if (code === 'Backspace') void browser.goUp();
  else if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
    if (browser.anchor === null) return false;
    app.activate(browser.anchor);
  } else return false;
  return true;
}
