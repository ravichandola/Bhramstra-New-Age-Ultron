import { defineConfig } from '@playwright/test';

/** Offline browser contracts. No live Auth, workspace, secret provider or credential configuration. */
export default defineConfig({
  testDir: '.',
  testMatch: 'security-center.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 30_000,
  outputDir: '../../test-results/security-ui',
  reporter: 'list',
  preserveOutput: 'never',
  use: {
    baseURL: 'http://127.0.0.1:5192',
    headless: true,
    // Enrollment data must never enter screenshots, traces, videos or error snapshots.
    screenshot: 'off', trace: 'off', video: 'off',
    viewport: { width: 1280, height: 900 },
  },
  projects: [
    { name: 'chromium' },
    { name: 'installed-chrome', use: { channel: 'chrome' } },
  ],
  webServer: {
    command: 'pnpm exec vite --config tests/security-ui/vite.config.ts',
    cwd: '../..',
    url: 'http://127.0.0.1:5192',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
