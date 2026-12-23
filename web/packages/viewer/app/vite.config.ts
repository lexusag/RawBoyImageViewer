import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The page of `windows/app`, RawBoy Viewer for Windows. */
export default defineConfig({
  root: here('.'),
  define: { RAWBOY_VERSION: JSON.stringify(process.env.RAWBOY_VERSION ?? '') },
  build: { outDir: here('../../../../windows/app/page'), emptyOutDir: true, target: 'es2022' },
});
