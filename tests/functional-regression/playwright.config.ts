import { resolve, sep } from 'node:path';
import { defineConfig, type ReporterDescription } from '@playwright/test';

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

/**
 * Set by the Admin Console's local runner (web/dev-runner): this run's own folder under .functional-runs/, for its
 * report, artifacts and a live events file. Without it, the command line works as before.
 */
const RUNS_DIR = resolve(import.meta.dirname, '../../.functional-runs');
const runDir = process.env.FR_RUN_DIR ? resolve(process.env.FR_RUN_DIR) : null;
if (runDir && !runDir.startsWith(RUNS_DIR + sep)) {
  throw new Error(`FR_RUN_DIR must be a folder under ${RUNS_DIR}.`);
}
const reporter: ReporterDescription[] = runDir
  ? [['list'], [resolve(import.meta.dirname, 'support/readableReporter.ts')], ['html', { open: 'never', outputFolder: resolve(runDir, 'report') }], [resolve(import.meta.dirname, '../../web/dev-runner/eventsReporter.ts')]]
  : [['list'], [resolve(import.meta.dirname, 'support/readableReporter.ts')], ['html', { open: 'never', outputFolder: '../../playwright-report/functional-regression' }]];

export default defineConfig({
  testDir: '.',
  outputDir: runDir ? resolve(runDir, 'artifacts') : '../../test-results/functional-regression',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 0,
  workers: process.env.FR_WORKERS ? Number(process.env.FR_WORKERS) : 2,
  reporter,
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
