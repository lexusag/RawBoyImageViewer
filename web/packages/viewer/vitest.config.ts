import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// `*.browser.test.ts` run in Chrome, because they need its file system: the installed one, or the one named by CHROME_PATH.
const executablePath = process.env.CHROME_PATH;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['test/**/*.test.ts'],
          exclude: ['test/**/*.browser.test.ts'],
        },
      },
      {
        test: {
          name: 'chrome',
          include: ['test/**/*.browser.test.{ts,tsx}'],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright({ launchOptions: executablePath ? { executablePath } : { channel: 'chrome' } }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
