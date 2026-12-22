import { expect, test } from 'vitest';
import { SharedBuffers, type WebView2 } from '../src/host-tauri/SharedBuffers.ts';

function fakeWebview() {
  let listener: Parameters<WebView2['addEventListener']>[1];
  const released: ArrayBuffer[] = [];
  const webview: WebView2 = {
    addEventListener: (_, l) => void (listener = l),
    releaseBuffer: (buffer) => void released.push(buffer),
  };
  const post = (additionalData: { rawboyShared?: number } | undefined, getBuffer: () => ArrayBuffer) =>
    listener(Object.assign(new Event('sharedbufferreceived'), { additionalData, getBuffer }));
  return { webview, post, released };
}

test('takes the bytes whether they or the answer come first', async () => {
  const { webview, post, released } = fakeWebview();
  const shared = new SharedBuffers(webview);
  const [a, b, c] = [1, 2, 3].map((n) => new ArrayBuffer(n));

  post({ rawboyShared: 1 }, () => a);
  expect(await shared.take({ id: 1, length: 1 })).toBe(a);

  const [second, third] = [shared.take({ id: 2, length: 2 }), shared.take({ id: 3, length: 3 })];
  post({ rawboyShared: 3 }, () => c);
  post({ rawboyShared: 2 }, () => b);
  expect(await second).toBe(b);
  expect(await third).toBe(c);

  shared.release(a);
  expect(released).toEqual([a]);
});

test("leaves other senders' buffers alone", () => {
  const { webview, post } = fakeWebview();
  new SharedBuffers(webview);
  let opened = 0;
  for (const data of [undefined, {}]) {
    post(data, () => {
      opened++;
      return new ArrayBuffer(1);
    });
  }
  expect(opened).toBe(0);
});

test('says so where there is no WebView2', () => {
  expect(() => new SharedBuffers()).toThrow('WebView2');
});
