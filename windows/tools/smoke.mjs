// Culls a folder in the built app with real keys, over the DevTools protocol, as `tools/smoke.sh` does on the Mac:
//
//   node windows/tools/smoke.mjs windows/target/debug/rawboy-viewer.exe
//
// Opens a photo from the command line, rates and turns it, looks at Help, puts a photo into the Recycle Bin, opens a folder by starting
// the app again, crashes the page to see it come back, and closes the window. Also checks what a screen reader is told. Prints how long each step took, and ends with 1 when one
// fails. Needs a debug build, as only those open the port. Works on a temporary folder.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 9334;
// GitHub's machines start slowly and draw without a graphics card.
const PATIENCE_MS = 90_000;
const exe = resolve(process.argv[2]);
const folder = mkdtempSync(join(tmpdir(), 'rawboy-viewer-'));
const picture = resolve(import.meta.dirname, '../../App/Assets.xcassets/AppIcon.appiconset/icon_256x256.png');
mkdirSync(join(folder, 'Other'));
for (const name of ['a.png', 'b.png', 'Київ 1.png', 'Other/c.png']) copyFileSync(picture, join(folder, name));

const start = (path) => spawn(exe, [path], { stdio: 'inherit', env: { ...process.env, RAWBOY_DEVTOOLS_PORT: String(PORT) } });

/** Waits until [test] gives something, and gives that. */
async function until(what, test) {
  const from = performance.now();
  let problem;
  while (performance.now() - from < PATIENCE_MS) {
    try {
      const value = await test();
      if (value) {
        console.log(`ok   ${what} (${Math.round(performance.now() - from)} ms)`);
        return value;
      }
    } catch (e) {
      problem = e;
    }
    await sleep(100);
  }
  throw new Error(`Not within ${PATIENCE_MS / 1000} s: ${what}`, { cause: problem });
}

/** The page, by the DevTools protocol. */
class Page {
  #waiting = new Map();
  #id = 0;

  static async at(address) {
    const page = new Page();
    page.socket = new WebSocket(address);
    page.socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const { resolve, reject } = page.#waiting.get(id) ?? {};
      page.#waiting.delete(id);
      if (error) reject?.(new Error(error.message));
      else resolve?.(result);
    };
    await new Promise((resolve, reject) => Object.assign(page.socket, { onopen: resolve, onerror: () => reject(new Error('No answer from the page')) }));
    return page;
  }

  send(method, params = {}) {
    const answer = Promise.withResolvers();
    this.#waiting.set(++this.#id, answer);
    this.socket.send(JSON.stringify({ id: this.#id, method, params }));
    return answer.promise;
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async press(code, windowsVirtualKeyCode, key = code) {
    const which = { code, key, windowsVirtualKeyCode };
    // Buttons are pressed by the character that Enter types.
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...which, ...(code === 'Enter' && { text: '\r' }) });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...which });
  }

  /** What a screen reader is told of: "role: name". */
  async spoken() {
    const { nodes } = await this.send('Accessibility.getFullAXTree');
    return nodes.filter((node) => !node.ignored).map(({ role, name }) => `${role?.value}: ${name?.value ?? ''}`);
  }
}

const app = start(join(folder, 'a.png'));
const ended = new Promise((done) => app.on('exit', done));
try {
  /** The page there is now. */
  const connect = async () => {
    const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    const found = pages.find(({ type }) => type === 'page');
    return found && Page.at(found.webSocketDebuggerUrl);
  };
  let page = await until('the page is there', connect);
  const says = (text) => async () => (await page.spoken()).find((line) => line.includes(text));
  const rating = (name) => () => existsSync(join(folder, name)) && /xmp:Rating[^-\d]+(-?\d)/.exec(readFileSync(join(folder, name), 'utf8'))?.[1];

  await until('the photo from the command line is in the viewer', says('image: a.png, 1 of 3'));
  await page.press('Digit4', 0x34, '4');
  await until('4 rates it, in its sidecar', async () => rating('a.xmp')() === '4');
  await until('and shows the next one', says('image: b.png, 2 of 3'));
  await page.press('KeyX', 0x58, 'x');
  await until('X rejects that one', async () => rating('b.xmp')() === '-1');
  await page.press('F1', 0x70);
  await until('F1 opens Help', says('dialog: Keys and gestures'));
  await page.press('Escape', 0x1b);
  await until('Esc closes it', async () => !(await says('dialog:')()));
  await page.press('KeyG', 0x47, 'g');
  await until('G goes back to the browser, whose tiles say what they are', says('option: a.png, PNG, 4 stars'));
  await page.evaluate(`[...document.querySelectorAll('[role=option]')].find((tile) => tile.ariaLabel.startsWith('b.png')).click()`);
  await page.press('Delete', 0x2e);
  await until('Delete asks', says('dialog:'));
  await page.press('Enter', 0x0d);
  await until('and moves the photo with its sidecar', () => !existsSync(join(folder, 'b.png')) && !existsSync(join(folder, 'b.xmp')));

  const second = start(join(folder, 'Other'));
  await until('a folder opens in the app that runs', says('option: c.png, PNG'));
  await until('and the second start ends', () => second.exitCode === 0);
  const violations = (await page.spoken()).filter((line) => /^(button|radio|option|treeitem|slider|combobox): $/.test(line));
  if (violations.length > 0) throw new Error(`Without a name for a screen reader: ${violations.join('; ')}`);
  console.log('ok   everything that can be used has a name');

  // Answers nothing, as there is no page any more.
  void page.send('Page.crash').catch(() => {});
  await sleep(2000);
  await until('after a crash the page is back, and says so', async () => {
    page = await connect();
    return (await page.spoken()).some((line) => line.includes('stopped unexpectedly'));
  });
  await until('with the folder that was open', says('option: c.png, PNG'));
  await page.evaluate(`[...document.querySelectorAll('.rbv-notice button')].find((button) => button.textContent === 'Show Report').click()`);
  const report = await until('the report tells what happened', () => page.evaluate(`document.querySelector('.rbv-report')?.textContent.includes('The page stopped') && document.querySelector('.rbv-report').textContent`));
  console.log(report.split('\n').slice(0, 12).map((line) => `     ${line}`).join('\n'));
  await page.press('Escape', 0x1b);

  // As the close button does.
  execFileSync('taskkill', ['/pid', String(app.pid)]);
  const code = await Promise.race([ended, sleep(PATIENCE_MS, 'it doesn’t close')]);
  if (code !== 0) throw new Error(`The app ended with ${code}`);
  console.log('ok   it closes');
} catch (e) {
  console.error('FAIL', e);
  app.kill();
  process.exitCode = 1;
} finally {
  await sleep(500);
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Still held by a process of the web view's.
  }
}
process.exit();
