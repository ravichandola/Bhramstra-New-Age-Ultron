import { RUN_TIMEOUTS } from '../../../src/regression/limits.ts';
import type { BrowserChannel } from '../browserChannel.ts';

export const SPEC_FILE_RE = /^t(\d{3,4})\.spec\.ts$/;
export const SETUP_FILE = 'auth.setup.ts';
export const REPORTER_FILE = 'reporter.mjs';
export const EVENT_PREFIX = '@@BH ';

export const TEST_TIMEOUT_MS = 60_000;
export const RETRIES = 1;

export function specFileName(index: number): string {
  return `t${String(index + 1).padStart(3, '0')}.spec.ts`;
}

export interface ConfigOptions {
  /** Where Playwright writes screenshots and traces (the run folder, outside any extension storage). */
  outputDir: string;
  headless: boolean;
  /** A login setup project runs first and saves the login state to this file. */
  setup?: { stateFile: string };
  /** An existing login state to load into every test, with no setup project. */
  storageState?: string;
  retries?: number;
  /** Tests run at the same time. Default 1. The login setup project still finishes first. */
  workers?: number;
  /** Installed browser to drive instead of Playwright's Chromium. */
  channel?: BrowserChannel;
}

/** playwright.config.ts for one suite run. Built from constants and JSON-escaped paths only. */
export function buildPlaywrightConfig(o: ConfigOptions): string {
  const state = o.setup?.stateFile ?? o.storageState;
  const regressionUse = state ? `, use: { storageState: ${JSON.stringify(state)} }` : '';
  const projects = o.setup
    ? `[
    { name: 'setup', testMatch: /auth\\.setup\\.ts$/, retries: 0, use: { trace: 'off', screenshot: 'off', video: 'off' } },
    { name: 'regression', testMatch: /t\\d+\\.spec\\.ts$/, dependencies: ['setup']${regressionUse} },
  ]`
    : `[{ name: 'regression', testMatch: /t\\d+\\.spec\\.ts$/${regressionUse} }]`;
  return `import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: ${JSON.stringify(o.outputDir)},
  timeout: ${TEST_TIMEOUT_MS},
  retries: ${o.retries ?? RETRIES},
  workers: ${o.workers ?? 1},
  fullyParallel: ${(o.workers ?? 1) > 1},
  reporter: [[${JSON.stringify(`./${REPORTER_FILE}`)}]],
  use: {
    headless: ${o.headless},
${o.channel ? `    channel: ${JSON.stringify(o.channel)},\n` : ''}    // Screenshots are taken by the spec itself on failure so password and sensitive fields can be masked.
    screenshot: 'off',
    trace: 'retain-on-failure',
    video: 'off',
    actionTimeout: ${RUN_TIMEOUTS.action},
    navigationTimeout: ${RUN_TIMEOUTS.navigation},
  },
  projects: ${projects},
});
`;
}

/**
 * Playwright reporter that prints one JSON line per test attempt. Our own constant source, written
 * next to the specs; the companion turns the facts into results. Never includes request or storage data.
 */
export const REPORTER_SOURCE = `const PREFIX = ${JSON.stringify(EVENT_PREFIX)};
const emit = (event) => process.stdout.write(PREFIX + JSON.stringify(event) + '\\n');
const flat = (steps) => (steps || []).filter((s) => s.category === 'test.step').map((s) => ({ title: String(s.title), failed: !!s.error, durationMs: typeof s.duration === 'number' && s.duration >= 0 ? Math.round(s.duration) : undefined }));

export default class BhramastraReporter {
  printsToStdio() { return true; }
  onTestBegin(test, result) {
    emit({ type: 'attempt-start', file: test.location.file, retry: result.retry, project: test.parent.project()?.name });
  }
  onTestEnd(test, result) {
    const final = result.status === 'passed' || result.status === 'skipped' || result.status === 'interrupted' || result.retry >= test.retries;
    emit({
      type: 'attempt-end',
      file: test.location.file,
      project: test.parent.project()?.name,
      retry: result.retry,
      final,
      status: result.status,
      durationMs: result.duration,
      error: result.error ? String(result.error.message || result.error) : undefined,
      steps: flat(result.steps),
      attachments: (result.attachments || []).filter((a) => a.path).map((a) => ({ name: a.name, contentType: a.contentType, path: a.path })),
      annotations: test.annotations.map((a) => ({ type: a.type, description: a.description })),
    });
  }
}
`;
