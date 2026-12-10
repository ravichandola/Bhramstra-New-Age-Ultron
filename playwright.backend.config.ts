import { defineConfig } from '@playwright/test';

/**
 * Backend E2E: the extension and the Admin Console against a local Supabase in Docker.
 * Run with `pnpm test:e2e:backend` (see docs/testing.md); the plain `pnpm test:e2e` does not include these.
 */
export default defineConfig({
  testDir: './e2e-backend',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    channel: 'chromium',
    headless: !process.env.HEADED,
    trace: 'retain-on-failure',
  },
  webServer: {
    // The Admin Console in mode "e2e", so it reads .env.e2e (the local stack) on top of any .env.
    command: 'pnpm exec vite --config admin/vite.config.ts --mode e2e --port 5175 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
