import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { startScanFixtureServer } from '../server/scan/fixtureServer.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../.output/chrome-mv3');

/** Runs a zero-setup (in-browser) Deep scan from the real side panel and returns the report text. */
async function runLiveDeepScan(
  seedPath: string,
  uncheck: string[] = [],
  check: string[] = []
): Promise<{ issues: string; report: string; counters: ReturnType<Awaited<ReturnType<typeof startScanFixtureServer>>['getCounters']> }> {
  const fixture = await startScanFixtureServer({ port: 0 });
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker');
    const extensionId = serviceWorker.url().split('/')[2] ?? '';

    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 820 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(panel.getByTestId('bhramastra-panel')).toBeVisible();
    await panel.getByTestId('tab-scan').click();
    await panel.getByTestId('scan-mode-deep').click();
    await expect(panel.getByTestId('companion-status-text')).toHaveText(/Browser-native|Playwright companion ready/);
    for (const key of uncheck) await panel.getByTestId(`scan-diagnostic-${key}`).uncheck();
    for (const testId of check) await panel.getByTestId(testId).check();

    await panel.getByTestId('scan-target-url-input').fill(`${fixture.origin}${seedPath}`);
    await panel.getByTestId('start-scan-btn').click();
    await expect(panel.getByTestId('scan-status-badge')).toHaveText(/completed/i, { timeout: 40_000 });
    return {
      issues: (await panel.getByTestId('scan-issues-section').textContent()) ?? '',
      report: (await panel.getByTestId('scan-report-view').textContent()) ?? '',
      counters: fixture.getCounters(),
    };
  } finally {
    await context.close();
    await fixture.close();
  }
}

test.describe.serial('in-browser (chrome.debugger) Deep scan diagnostics', () => {
  test('reports Audits, security headers, network and accessibility findings without the companion', async () => {
    test.setTimeout(90_000);
    const { issues, report } = await runLiveDeepScan('/a11y-issues');
    console.log('LIVE ISSUES', issues.slice(0, 1500));
    expect(issues).toContain('Accessible names of controls');
    expect(issues).toContain('Image text alternatives');
    expect(issues).toContain('Security response headers');
    // JavaScript coverage still needs the Profiler domain, which chrome.debugger lacks.
    expect(report).toContain('Some browser diagnostics unsupported here');
    // Audits, Network and the AX tree are now readable, so they must not be reported as unavailable.
    expect(report).not.toContain('Browser diagnostics unavailable');
    // The scanner's own tab navigation must not be reported as a problem with the site.
    expect(report).not.toContain('NavigationEntryMarkedSkippable');
  });

  test('surfaces a Chrome-reported CSP issue for the page', async () => {
    test.setTimeout(90_000);
    const { issues } = await runLiveDeepScan('/browser-issues');
    expect(issues).toContain('Browser-reported issues');
  });

  test('honours the diagnostics checkboxes', async () => {
    test.setTimeout(90_000);
    const { issues } = await runLiveDeepScan('/a11y-issues', ['accessibility', 'network']);
    expect(issues).not.toContain('Accessible names of controls');
    expect(issues).not.toContain('Security response headers');
  });

  test('simulates API failures in the browser: fragile page fails, resilient page passes, nothing faulted reaches the server', async () => {
    test.setTimeout(150_000);
    const fragile = await runLiveDeepScan('/fragile', [], ['scan-resilience-checkbox']);
    console.log('LIVE FAULT fragile', fragile.report.match(/When GET \/api\/products.{0,140}/)?.[0]);
    expect(fragile.report).toContain('Uncaught error when an API fails');
    expect(fragile.report).toContain('When GET /api/products returns HTTP 500: possible problem');
    expect(fragile.report).toContain('returns an empty response');
    expect(fragile.report).not.toContain('Failure simulation unavailable');
    // Only the crawl visit and the baseline visit reached the API; every faulted request was answered in the browser.
    expect(fragile.counters.productsApiHits).toBe(2);

    const resilient = await runLiveDeepScan('/resilient', [], ['scan-resilience-checkbox']);
    expect(resilient.report).toContain('Handling of a failing API');
    expect(resilient.report).not.toContain('Uncaught error when an API fails');
    expect(resilient.report).not.toContain('Content lost when an API fails');
    expect(resilient.counters.productsApiHits).toBe(2);
  });


  test('runs the slow-connection test in the browser and flags a heavy page', async () => {
    test.setTimeout(120_000);
    const { issues, report } = await runLiveDeepScan('/heavy', [], ['scan-throttling-checkbox']);
    console.log('LIVE THROTTLE', report.match(/On a slow 4G.{0,260}/)?.[0] ?? issues.slice(0, 200));
    expect(report).toContain('Load time on a slow connection');
    expect(report).toContain('slow 4G connection');
    expect(report).toContain('possible problem');
    expect(report).toContain('/assets/heavy-bundle.js');
    // It ran, so it must not claim to be unavailable.
    expect(report).not.toContain('Slow-network test unavailable');
  });

  test('flags a page that cannot finish loading on the slow connection instead of skipping it', async () => {
    test.setTimeout(120_000);
    const { report } = await runLiveDeepScan('/slow-document', [], ['scan-throttling-checkbox']);
    expect(report).toContain('Load time on a slow connection');
    expect(report).toContain('was still loading after 15');
    expect(report).toContain('/assets/oversized-bundle.js');
    expect(report).not.toContain('Slow-network test did not cover everything');
  });

  test('cuts the connection in the browser and flags a page that breaks or blanks', async () => {
    test.setTimeout(120_000);
    const fragile = await runLiveDeepScan('/offline-fragile', [], ['scan-offline-checkbox']);
    console.log('LIVE OFFLINE fragile', fragile.report.match(/When the connection is lost.{0,120}/)?.[0]);
    expect(fragile.report).toContain('Uncaught error when the connection is lost');
    expect(fragile.report).toContain('When the connection is lost: possible problem, uncaught');
    expect(fragile.report).not.toContain('Connection-loss test unavailable');

    const blank = await runLiveDeepScan('/offline-blank', [], ['scan-offline-checkbox']);
    expect(blank.report).toContain('Content lost when the connection is lost');
  });

  test('leaves pages alone that tell the user or stay usable when the connection is lost', async () => {
    test.setTimeout(120_000);
    const aware = await runLiveDeepScan('/offline-aware', [], ['scan-offline-checkbox']);
    expect(aware.report).toContain('Handling of a lost connection');
    expect(aware.report).not.toContain('Uncaught error when the connection is lost');
    expect(aware.report).not.toContain('Content lost when the connection is lost');
  });

  test('leaves a light page alone on the slow connection', async () => {
    test.setTimeout(120_000);
    const { report } = await runLiveDeepScan('/resilient', [], ['scan-throttling-checkbox']);
    expect(report).toContain('Behaviour on a slow connection');
    expect(report).not.toContain('Load time on a slow connection');
  });

});
