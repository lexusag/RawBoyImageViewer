import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The page of `windows/contract`, the app that runs the `FileHost` contract in a real WebView2. */
export default defineConfig({
  root: here('.'),
  // Vitest itself needs its own server, which that page doesn't have.
  resolve: { alias: { vitest: here('./tinyVitest.ts') } },
  build: { outDir: here('../../../../../windows/contract/page'), emptyOutDir: true, target: 'es2022' },
});
