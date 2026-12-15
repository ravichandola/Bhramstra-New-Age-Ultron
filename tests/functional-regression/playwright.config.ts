import { defineConfig } from '@playwright/test';

/**
 * Functional and regression suite: end-to-end flows across the Admin Console and the extension, positive and
 * negative, against the local Supabase in Docker. It runs only on demand, with `pnpm test:functional`
 * (scripts/functional.mjs), never in CI. See tests/functional-regression/README.md.
 */
if (process.env.CI) {
  throw new Error('The functional regression suite is not run in CI. Run it on a developer machine with `pnpm test:functional`.');
}
if (!process.env.BHRAMASTRA_FUNCTIONAL) {
  throw new Error('Run the functional regression suite with `pnpm test:functional`: it starts the checks and builds the suite needs.');
}

export const ADMIN_PORT = 5177;

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/functional-regression',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 0,
  workers: process.env.FR_WORKERS ? Number(process.env.FR_WORKERS) : 2,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report/functional-regression' }]],
  use: {
    channel: 'chromium',
    headless: !process.env.HEADED,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    baseURL: `http://127.0.0.1:${ADMIN_PORT}`,
    viewport: { width: 1280, height: 900 },
  },
  projects: [
    { name: 'admin', testDir: './admin' },
    { name: 'extension', testDir: './extension' },
    { name: 'cross', testDir: './cross' },
  ],
  webServer: {
    // The Admin Console in mode "e2e": it reads .env.e2e (the local stack), never the hosted project in .env.
    command: `pnpm exec vite --config web/vite.config.ts --mode e2e --port ${ADMIN_PORT} --strictPort --host 127.0.0.1`,
    cwd: '../..',
    url: `http://127.0.0.1:${ADMIN_PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
