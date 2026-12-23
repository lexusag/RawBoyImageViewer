import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** `npm run story`: the screens in any browser, over a disk in memory. For development only. */
export default defineConfig({ root: fileURLToPath(new URL('.', import.meta.url)) });
