import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { CrashReports } from '../../src/host/index.ts';
import { CrashBoundary, CrashReport } from '../../src/ui/index.ts';

let root: Root;
let page: HTMLElement;
let what: string | null;
let errors: string[];
const crashes: CrashReports = {
  note() {},
  error: (title, detail) => void errors.push(`${title}\n${detail}`),
  unseen: async () => what,
  markSeen: async () => void (what = null),
  report: async () => ({ path: 'C:\\crash\\report.txt', text: 'The page stopped' }),
};

beforeEach(() => {
  [what, errors] = [null, []];
  page = document.body.appendChild(document.createElement('div'));
  root = createRoot(page, { onCaughtError() {} });
});
afterEach(() => {
  root.unmount();
  page.remove();
});
const button = (name: string) => [...page.querySelectorAll('button')].find((b) => b.textContent === name);

test('tells of a crash once, and shows the report', async () => {
  const revealed: string[] = [];
  const show = (isOpen: boolean) => root.render(
    <CrashReport
      crashes={crashes} appName="RawBoy Viewer" isOpen={isOpen} onOpen={() => show(true)} onClose={() => show(false)}
      reveal={async (path) => void revealed.push(path)}
    />,
  );
  show(false);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(page.textContent).toBe('');
  root.unmount();
  root = createRoot(page);
  what = 'The page stopped';
  show(false);
  await vi.waitFor(() => expect(page.querySelector('[role=status]')?.textContent).toContain('RawBoy Viewer stopped unexpectedly'));
  button('Show Report')!.click();
  await vi.waitFor(() => expect(page.querySelector('dialog[open] pre')?.textContent).toBe('The page stopped'));
  expect(what).toBe(null);
  button('Show File in Explorer')!.click();
  expect(revealed).toEqual(['C:\\crash\\report.txt']);
  button('Close')!.click();
  await vi.waitFor(() => expect(page.textContent).toBe(''));
});

test('a page that can’t be drawn says so and offers to start again', async () => {
  const Broken = () => {
    throw new Error('no such colour');
  };
  root.render(<CrashBoundary crashes={crashes}><Broken /></CrashBoundary>);
  await vi.waitFor(() => expect(button('Start Again')).toBeTruthy());
  expect(errors.length).toBe(1);
  expect(errors[0]).toMatch(/couldn’t be drawn\nError: no such colour[^]*In:\s+at Broken/);
});
