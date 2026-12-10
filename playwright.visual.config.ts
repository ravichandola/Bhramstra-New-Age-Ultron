import { defineConfig } from '@playwright/test';

/**
 * Visual regression screenshots (e2e-visual/). Run with `pnpm test:visual`, which builds the apps and runs this
 * config inside the official Playwright Docker image, so the screenshots match on every machine and in CI.
 * See docs/testing.md.
 */
if (!process.env.BHRAMASTRA_VISUAL_DOCKER) {
  throw new Error('The visual tests only run in the Playwright Docker image, so screenshots match CI. Use `pnpm test:visual` or `pnpm test:visual:update`.');
}

export default defineConfig({
  testDir: './e2e-visual',
  outputDir: 'test-results/visual',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}{ext}',
  timeout: 120_000,
  expect: {
    timeout: 15_000,
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixelRatio: 0.001 },
  },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/visual' }]] : 'list',
  use: {
    channel: 'chromium',
    headless: true,
    locale: 'en-GB',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  webServer: {
    // The Admin Console built in mode "e2e" (local Supabase) by scripts/visual.mjs, served as static files.
    command: 'node scripts/serve-static.mjs dist-admin-e2e 5176',
    url: 'http://127.0.0.1:5176',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
