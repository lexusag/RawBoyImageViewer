import type { AppModel } from '../AppModel.ts';

/** Rates, turns or removes the selected photos, or the one in the preview; false when the key isn't for that. */
function cullingKey(app: AppModel, code: string): boolean {
  const { culling, browser } = app;
  const ids = browser.targets.map((p) => p.id);
  const stars = /^(?:Digit|Numpad)([0-5])$/.exec(code)?.[1];
  if (stars !== undefined) culling.setStars(ids, Number(stars));
  else if (code === 'KeyP') culling.toggleFlag(ids, 'pick');
  else if (code === 'KeyX') culling.toggleFlag(ids, 'reject');
  else if (code === 'KeyU') culling.clearFlag(ids);
  else if (code === 'BracketLeft' || code === 'BracketRight') void culling.rotate(ids, code === 'BracketRight');
  else if (code === 'KeyS' && browser.current) app.openSlideshow(browser.current.id);
  else if (code === 'Delete') void app.recycleSelected();
  else return false;
  return true;
}

/**
 * What a key does in the browser, by the key's place on the keyboard, so other layouts work; false when it isn't one of ours.
 * [columns] is how far Up and Down go.
 */
export function browserKey(app: AppModel, { code, ctrlKey, metaKey, altKey, shiftKey, repeat }: KeyboardEvent, columns: number): boolean {
  const { browser, actions } = app;
  if (altKey) return false;
  if (shiftKey) {
    if (!ctrlKey && !metaKey) return false;
    if (code === 'KeyE') actions.export();
    else if (code === 'KeyK') actions.collage();
    else if (code === 'KeyN') void actions.newFolder();
    else return false;
    return true;
  }
  if (ctrlKey || metaKey) {
    if (code === 'KeyA') browser.selectAll();
    else if (code === 'KeyC') void (repeat || actions.copy());
    else if (code === 'KeyV') void (repeat || actions.paste());
    else if (code === 'KeyZ') void (repeat || app.undo());
    else if (code === 'Backspace') void (repeat || app.recycleSelected());
    else if (code === 'ArrowUp') void browser.goUp();
    else if (code === 'KeyO' && app.hosts.shell?.can.pickFolder) void app.chooseFolder();
    else return false;
    return true;
  }
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[code];
  if (step !== undefined) browser.move(step);
  // Still held since the viewer closed, or opening it.
  else if (repeat && code !== 'Backspace') return true;
  else if (code === 'F2') void actions.rename();
  else if (code === 'KeyE') void actions.openInEditor();
  else if (code === 'Escape') browser.clearSelection();
  else if (code === 'Backspace') void browser.goUp();
  else if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
    if (browser.anchor === null) return false;
    app.activate(browser.anchor);
  } else return cullingKey(app, code);
  return true;
}
