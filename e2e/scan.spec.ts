import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SCAN_SCHEMA_VERSION, type ScanRequest } from '../src/scan/contracts.ts';
import { collectDomSnapshotInPage } from '../src/scan/domSnapshotCollector.ts';
import { buildScanReport, buildScanReportJson, buildScanReportMarkdown } from '../src/scan/report.ts';
import { startScanCompanionServer } from '../server/scan/companion.ts';
import { runDeepCrawl } from '../server/scan/crawler.ts';
import { startScanFixtureServer } from '../server/scan/fixtureServer.ts';
import { waitForPanel } from './panel';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../.output/chrome-mv3');
const CLI_BUNDLE_PATH = path.resolve(__dirname, '../dist-server/cli.mjs');

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker');
  }
  const extensionId = serviceWorker.url().split('/')[2] ?? '';
  return { context, extensionId };
}

async function openSidePanelPopup(
  context: BrowserContext,
  width: number
): Promise<Page> {
  const [sw] = context.serviceWorkers();
  if (!sw) throw new Error('Extension service worker missing');

  const popupPromise = context.waitForEvent('page', (p) =>
    p.url().includes('/sidepanel.html')
  );
  await sw.evaluate(
    async ({ panelWidth }) => {
      await chrome.windows.create({
        url: chrome.runtime.getURL('sidepanel.html'),
        type: 'popup',
        width: panelWidth,
        height: 780,
      });
    },
    { panelWidth: width }
  );
  const panel = await popupPromise;
  await panel.setViewportSize({ width, height: 780 });
  await waitForPanel(panel);
  return panel;
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
}

test.describe.serial('Bhramastra Domain-Aware Exploratory Scan E2E', () => {
  test('serializes collectDomSnapshotInPage in real Chromium without closure dependencies', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(`${fixture.origin}/`, { waitUntil: 'domcontentloaded' });
      const raw = await page.evaluate(collectDomSnapshotInPage, { budgetMs: 2000 });
      expect(raw.isTopFrame).toBe(true);
      expect(raw.pathname).toBe('/');
      expect(raw.images.length).toBeGreaterThanOrEqual(4);
      expect(raw.formControls.length).toBeGreaterThanOrEqual(3);
      expect(raw.interactiveControls.length).toBeGreaterThan(0);
    } finally {
      await browser.close();
      await fixture.close();
    }
  });

  test('Quick audit via production sidepanel.html: active tab binding, image/label/fixture checks, link probes, wrong tab rejection, reload recovery, and 5s budget', async () => {
    const fixture = await startScanFixtureServer({ port: 4174 });
    const { context } = await launchExtensionContext();

    try {
      // Navigate initial normal window tab to the scan fixture
      const pages = context.pages();
      const targetTab = pages[0] ?? (await context.newPage());
      await targetTab.goto(`${fixture.origin}/`, { waitUntil: 'networkidle' }).catch(() =>
        targetTab.goto(`${fixture.origin}/`, { waitUntil: 'domcontentloaded' })
      );
      await targetTab.evaluate(() => {
        document.querySelector('[data-testid="hero-broken-img"]')
          ?.setAttribute('data-testid', `hero-broken-${'x'.repeat(150)}`);
        for (let index = 0; index < 2; index += 1) {
          const frame = document.createElement('iframe');
          frame.hidden = true;
          document.body.appendChild(frame);
        }
      });

      // Open production sidepanel.html in its own popup window (leaves normal window active tab bound)
      const panel = await openSidePanelPopup(context, 360);
      await panel.getByTestId('tab-scan').click();
      await expect(panel.getByTestId('scan-tab-view')).toBeVisible();
      await assertNoHorizontalOverflow(panel);

      await panel.setViewportSize({ width: 420, height: 780 });
      await assertNoHorizontalOverflow(panel);

      await expect(panel.getByTestId('quick-active-tab-url')).toHaveText(
        `${fixture.origin}/`
      );
      {
        const advanced = panel.getByTestId('scan-advanced-toggle');
        if ((await advanced.getAttribute('aria-expanded')) === 'false') await advanced.click();
      }
      await expect(panel.getByTestId('scan-domain-select')).toHaveAttribute('data-value', 'generic');
      await expect(panel.getByTestId('quick-fixture-checkbox')).toBeVisible();

      // Enable Quick fixture control check + Page + up to 4 link checks
      await panel.getByTestId('quick-preset-select').click();
      await panel.getByTestId('quick-preset-select-option-page_plus_links').click();
      await panel.getByTestId('quick-fixture-checkbox').check();

      const t0 = Date.now();
      await panel.getByTestId('start-scan-btn').click();
      await expect(panel.getByTestId('scan-status-badge')).toHaveText(/completed/i, {
        timeout: 6000,
      });
      const quickDurationMs = Date.now() - t0;
      expect(quickDurationMs).toBeLessThan(5000);

      // Verify summary & findings
      await expect(panel.getByTestId('summary-inspected-pages')).toHaveText('1');
      await expect(panel.getByTestId('scan-page-attempt-summary'))
        .toHaveText('1 page attempted · 1 inspected · 0 restricted · 0 redirected/failed');
      const attemptedPages = panel.getByTestId('scan-attempted-page');
      await expect(attemptedPages).toHaveCount(1);
      await expect(attemptedPages.first()).toContainText(`${fixture.origin}/`);
      await expect(attemptedPages.first()).toContainText('Inspected');
      await expect(attemptedPages.first()).toContainText('Unavailable');
      await expect(panel.getByTestId('summary-reachable-links')).toBeVisible();
      await expect(panel.getByTestId('scan-issues-list')).toContainText('BROKEN_IMAGE');
      await expect(panel.getByTestId('scan-issues-list')).toContainText('DOMAIN_RULE_VIOLATION');
      await expect(panel.getByTestId('scan-coverage-list')).toContainText('lazy_image_pending');
      await expect(panel.getByTestId('scan-coverage-list')).toContainText('placeholder_image');
      await expect(panel.getByTestId('scan-coverage-list')).toContainText('probe_head_fallback_disabled');
      const activePage = panel.getByTestId('scan-page-result').first();
      await expect(activePage).toContainText(`${fixture.origin}/`);
      await expect(activePage.getByTestId('scan-check-result').filter({ hasText: 'BROKEN_IMAGE' })).toBeVisible();
      await expect(activePage.getByTestId('scan-check-result').filter({ hasText: 'Open help dialog' }))
        .toContainText('PASS');
      const aboutProbe = panel.getByTestId('scan-page-result').filter({ hasText: 'HTTP 405' });
      await expect(aboutProbe).toContainText(`${fixture.origin}/about`);
      await aboutProbe.locator('summary').click();
      await expect(aboutProbe.getByTestId('scan-check-result')).toContainText('SKIPPED');
      await expect(aboutProbe.getByTestId('scan-check-result')).toContainText('HTTP link reachability');
      const probeCoverage = panel.getByTestId('scan-coverage-list').getByRole('listitem')
        .filter({ hasText: 'probe_head_fallback_disabled' });
      await expect(probeCoverage.getByRole('link')).toHaveText(`${fixture.origin}/about`);
      await expect(probeCoverage).toContainText('Check HTTP link reachability');
      const iframeCoverage = panel.getByTestId('scan-coverage-list').getByRole('listitem')
        .filter({ hasText: 'iframe_not_covered' });
      await expect(iframeCoverage).toContainText('The page contains 2 embedded frames');
      await expect(iframeCoverage).toContainText('The scan checked the main page');
      const issueCard = panel.getByTestId('scan-issue-item').filter({ hasText: 'hero-broken' });
      await expect(issueCard).toHaveCount(1);
      await panel.setViewportSize({ width: 360, height: 780 });
      expect(await issueCard.evaluate((card) => card.scrollWidth <= card.clientWidth)).toBe(true);
      expect(await iframeCoverage.evaluate((card) => card.scrollWidth <= card.clientWidth)).toBe(true);
      await assertNoHorizontalOverflow(panel);

      await panel.evaluate(() => {
        const main = document.querySelector('main')!;
        main.scrollTop = main.scrollHeight;
      });
      // The last thing on the page is the button that clears the history, below the report and its coverage section.
      const bottomGap = await panel.getByTestId('scan-clear-all-btn').evaluate((last) => {
        const main = last.closest('main')!;
        return main.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
      });
      expect(bottomGap).toBeLessThanOrEqual(21);
      await panel.mouse.move(180, 620);
      await panel.mouse.wheel(0, 1800);
      await expect.poll(() => panel.getByRole('main').evaluate((main) =>
        Math.abs(main.scrollHeight - main.clientHeight - main.scrollTop)
      )).toBeLessThanOrEqual(1);
      const shellScroll = await panel.getByTestId('bhramastra-panel').evaluate((shell) => ({
        shell: shell.scrollTop,
        document: document.scrollingElement?.scrollTop,
        top: shell.getBoundingClientRect().top,
      }));
      expect(shellScroll).toEqual({ shell: 0, document: 0, top: 0 });
      await expect(panel.getByTestId('tab-scan')).toBeInViewport();
      await expect(panel.getByTestId('scan-coverage-section')).toBeInViewport();

      await panel.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (value: string) => {
              sessionStorage.setItem('copied-scan-card', value);
            },
          },
        });
      });
      await issueCard.getByTestId('copy-scan-issue').click();
      await expect(issueCard.getByTestId('copy-scan-issue')).toHaveText('Copied');
      expect(await panel.evaluate(() => sessionStorage.getItem('copied-scan-card'))).toContain('Category: BROKEN_IMAGE');
      await iframeCoverage.getByTestId('copy-scan-coverage').click();
      expect(await panel.evaluate(() => sessionStorage.getItem('copied-scan-card'))).toContain('The page contains 2 embedded frames');

      // Verify fixture control opened dialog and excluded destinations had ZERO writes
      const counters = fixture.getCounters();
      expect(counters.restrictedWrites).toBe(0);
      expect(counters.restrictedClicks).toBe(0);
      expect(counters.formSubmissions).toBe(0);
      expect(counters.bannedRouteHits).toBe(0);
      expect(counters.aboutGetCount).toBe(0);

      // Use the Export tab to download the selected format.
      await panel.getByTestId('tab-export').click();
      await expect(panel.getByTestId('export-download-btn')).toHaveCount(0);
      await panel.getByTestId('export-scan-toggle').click();
      await expect(panel.getByTestId('export-functional-toggle')).toHaveAttribute('aria-expanded', 'false');
      const format = panel.getByTestId('export-format');
      await format.locator('label', { has: panel.locator('input[value="json"]') }).click();
      await expect(panel.getByTestId('export-preview')).toContainText('"BROKEN_IMAGE"');
      await expect(panel.getByTestId('export-status')).toHaveCount(0);
      await expect(panel.getByTestId('export-download-btn')).toHaveCount(1);
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-preview')).toContainText('"BROKEN_IMAGE"');
      await expect(panel.getByTestId('export-preview')).toContainText('"responseStatus": null');
      await format.locator('label', { has: panel.locator('input[value="md"]') }).click();
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-preview')).toContainText('## Working Summary');
      await expect(panel.getByTestId('export-preview')).toContainText('## Page Results');
      await expect(panel.getByTestId('export-preview')).toContainText('## Pages Attempted');
      await format.locator('label', { has: panel.locator('input[value="html"]') }).click();
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-preview')).toContainText('<h2>Page Results</h2>');
      await expect(panel.getByTestId('export-preview')).toContainText('<h2>Pages Attempted</h2>');
      await expect(panel.getByTestId('export-preview')).toContainText('/about');
      expect(await panel.getByTestId('export-preview').locator('pre').evaluate((pre) =>
        pre.scrollWidth <= pre.clientWidth)).toBe(true);

      // Reload sidepanel.html -> persisted Quick scan report restores immediately
      await panel.reload();
      await waitForPanel(panel);
      await panel.getByTestId('tab-scan').click();
      await expect(panel.getByTestId('scan-working-summary')).toBeVisible();
      await expect(panel.getByTestId('summary-inspected-pages')).toHaveText('1');

      // Wrong active tab test: open about:blank as active tab in normal window while fixture stays in background tab
      const blankTab = await targetTab.evaluate(() => window.open('about:blank', '_blank') !== null);
      expect(blankTab).toBe(true);
      await panel.getByTestId('refresh-active-tab-btn').click();
      await expect(panel.getByTestId('quick-active-tab-url')).toContainText(/not supported/i);
      // The form blocks the start instead of letting the scan fail, and says what to do.
      await expect(panel.getByTestId('start-scan-btn')).toBeDisabled();
      // The instruction is shown once, in the box above; the separate hint is not repeated for this case.
      await expect(panel.getByTestId('quick-active-tab-url')).toContainText(/Open an http or https/i);
      await expect(panel.getByTestId('start-scan-hint')).toHaveCount(0);
    } finally {
      await context.close();
      await fixture.close();
    }
  });

  test('Deep enforces the target policy before document and subresource redirects', async () => {
    const startServer = async (handler: http.RequestListener) => {
      const server = http.createServer(handler);
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture server address');
      return {
        origin: `http://127.0.0.1:${address.port}`,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
      };
    };

    const requestsOutsideTarget: string[] = [];
    const otherServer = await startServer((req, res) => {
      requestsOutsideTarget.push(req.url ?? '');
      res.end('Separate fixture origin');
    });
    const targetRequests: string[] = [];
    const target = await startServer((req, res) => {
      const requestPath = req.url ?? '/';
      targetRequests.push(requestPath);
      const redirects: Record<string, string> = {
        '/public-redirect': `${otherServer.origin}/document`,
        '/api/other-origin': `${otherServer.origin}/api`,
        '/api/restricted-route': '/__fixture/restricted',
        '/spa': '/about',
      };
      const destination = redirects[requestPath];
      if (destination) {
        res.writeHead(302, { Location: destination }).end();
        return;
      }
      res.setHeader('Content-Type', 'text/html');
      res.end(requestPath === '/' ? `<!doctype html>
        <main data-testid="app-ready">
          <a href="/public-redirect">External redirect</a>
          <a href="/spa">Approved redirect</a>
          <script>
            fetch('/api/other-origin').catch(() => {});
            fetch('/api/restricted-route').catch(() => {});
            if (navigator.onLine) fetch('/api/online').catch(() => {});
            navigator.serviceWorker.register('/fixture-worker.js').catch(() => {});
          </script>
        </main>` : '<main data-testid="app-ready">Approved page</main>');
    });
    try {
      const run = await runDeepCrawl({
        requestId: 'deep-network-policy',
        mode: 'deep',
        targetUrl: target.origin,
        domainProfileId: 'generic',
        targetProfileId: 'local-fixture-generic',
        maxPages: 5,
        checkInteractions: false,
      }, { extraAllowedOrigins: [target.origin] });
      expect(run.status).toBe('completed');
      expect(run.pages.find((page) => page.displayUrl.endsWith('/public-redirect'))?.inspectionScope)
        .toBe('restricted');
      expect(run.pages.find((page) => page.displayUrl.endsWith('/about'))?.responseStatus).toBe(200);
      expect(targetRequests).toEqual(expect.arrayContaining([
        '/api/other-origin', '/api/restricted-route', '/api/online',
      ]));
      expect(targetRequests).not.toContain('/__fixture/restricted');
      expect(targetRequests).not.toContain('/fixture-worker.js');
      expect(requestsOutsideTarget).toEqual([]);
      expect(buildScanReport(run).coverageDetails).toEqual(expect.arrayContaining([
        expect.objectContaining({
          pageUrl: `${target.origin}/`,
          target: `${target.origin}/api/other-origin`,
          status: 'RESTRICTED',
          observed: expect.stringContaining(`${otherServer.origin}/api`),
        }),
      ]));
    } finally {
      await target.close();
      await otherServer.close();
    }
  });

  test('Deep scan surfaces Chrome-reported issues (CDP Audits) and perf telemetry as findings', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      const run = await runDeepCrawl(
        {
          requestId: 'e2e-deep-audits',
          mode: 'deep',
          targetUrl: `${fixture.origin}/browser-issues`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      expect(run.status).toBe('completed');
      const outcomes = run.pages.flatMap((p) => p.outcomes);
      const audits = outcomes.filter((o) => o.category === 'BROWSER_ISSUE');
      expect(audits.some((o) => o.severity === 'high' && /CSP violation.*inline content/.test(o.evidence.observed ?? ''))).toBe(true);
      // CDP telemetry is evaluated into PerformanceBudget outcomes (PASS on this tiny page).
      expect(outcomes.some((o) => o.checkType === 'PerformanceBudget' && o.status === 'PASS')).toBe(true);
      // No query strings or secrets leak through audit evidence.
      expect(JSON.stringify(audits)).not.toMatch(/token=|secret/i);
    } finally {
      await fixture.close();
    }
  });

  test('Deep scan flags missing security headers and heavy network assets, and passes a hardened page', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    const scan = (route: string) =>
      runDeepCrawl(
        {
          requestId: `e2e-deep-net-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      ).then((run) => run.pages.flatMap((p) => p.outcomes));
    try {
      const bad = await scan('network-issues');
      const headerFails = bad.filter((o) => o.category === 'SECURITY_HEADER');
      // http fixture: HSTS not applicable, so CSP, nosniff and clickjacking protection fail.
      expect(headerFails.map((o) => o.target).sort()).toEqual([
        'Clickjacking protection',
        'Content-Security-Policy',
        'X-Content-Type-Options',
      ]);
      expect(headerFails.every((o) => o.severity === 'high')).toBe(true);
      const net = bad.filter((o) => o.category === 'NETWORK_BUDGET').map((o) => o.evidence.observed ?? '');
      expect(net.some((t) => /transferred 1,1\d\d KB/.test(t))).toBe(true);
      expect(net.some((t) => /without Content-Encoding/.test(t))).toBe(true);
      expect(net.some((t) => /no cache headers/.test(t))).toBe(true);

      const good = await scan('secure-headers');
      const goodHeaders = good.filter((o) => o.checkType === 'SecurityHeader');
      expect(goodHeaders).toHaveLength(3);
      expect(goodHeaders.every((o) => o.status === 'PASS')).toBe(true);
    } finally {
      await fixture.close();
    }
  });

  test('Deep scan reads the accessibility tree and flags unnamed controls, missing alt, headings and landmarks', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      const run = await runDeepCrawl(
        {
          requestId: 'e2e-deep-a11y',
          mode: 'deep',
          targetUrl: `${fixture.origin}/a11y-issues`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const a11y = run.pages.flatMap((p) => p.outcomes).filter((o) => o.category === 'A11Y_VIOLATION');
      const summary = a11y.map((o) => `${o.ruleId}|${o.severity}|${o.target}|${o.evidence.observed}`);
      console.log('A11Y', JSON.stringify(summary));
      expect(summary.some((t) => /^ax-name\|medium\|button\[data-testid="icon-btn"\]/.test(t))).toBe(true);
      expect(summary.some((t) => /^ax-name\|medium\|a\[data-testid="icon-link"\]/.test(t))).toBe(true);
      expect(summary.some((t) => /^ax-image-alt\|medium\|img\[data-testid="no-alt-img"\]/.test(t))).toBe(true);
      expect(summary.some((t) => /^ax-heading\|low\|.*h1 is followed by h3/.test(t))).toBe(true);
      expect(summary.some((t) => /^ax-landmark\|medium\|.*2 main landmarks/.test(t))).toBe(true);
      expect(summary.some((t) => /^ax-landmark\|low\|.*navigation landmarks share no label/.test(t))).toBe(true);
      // The named button must not be reported.
      expect(summary.join('\n')).not.toContain('named-btn');
    } finally {
      await fixture.close();
    }
  });

  test('Deep scan reports runtime errors with a source location, never the message, and caps floods', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      const run = await runDeepCrawl(
        {
          requestId: 'e2e-deep-runtime',
          mode: 'deep',
          targetUrl: `${fixture.origin}/runtime-locations`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const page = run.pages[0]!;
      const runtime = page.outcomes.filter((o) => o.category === 'CONSOLE_ERROR' && o.status === 'FAIL');
      console.log('RUNTIME', JSON.stringify(runtime.map((o) => [o.id.split(':')[1], o.evidence.errorClass, o.evidence.detail, o.occurrenceCount])));
      const exceptions = runtime.filter((o) => o.id.includes(':pageerror:'));
      // Unhandled rejection (Error) and thrown TypeError, each tied to the external script.
      expect(exceptions.map((o) => o.evidence.errorClass).sort()).toEqual(['Error', 'TypeError']);
      expect(exceptions.every((o) => /^at \/assets\/runtime-boom\.js:\d+:\d+$/.test(o.evidence.detail ?? ''))).toBe(true);
      // 15 distinct console locations were raised; at most 10 console findings are kept, and the
      // flood does not displace the two exceptions.
      expect(runtime.filter((o) => o.id.includes(':console-error:')).length).toBe(10);
      expect(runtime.some((o) => o.id.includes(':console-error:') && /^at \/assets\/runtime-boom\.js:\d+:\d+$/.test(o.evidence.detail ?? ''))).toBe(true);
      expect(page.coverageEvents.some((c) => c.code === 'collection_limit' && /further console or exception/.test(c.message))).toBe(true);
      // Neither the message text nor the query string may reach the report.
      expect(JSON.stringify(run)).not.toMatch(/secret|Bearer|token123/i);
    } finally {
      await fixture.close();
    }
  });

  test('Deep scan skips the diagnostic groups that were turned off and keeps the rest', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    const scan = async (route: string, diagnostics?: ScanRequest['diagnostics']) => {
      const run = await runDeepCrawl(
        {
          requestId: `e2e-deep-toggle-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
          diagnostics,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const outcomes = run.pages.flatMap((p) => p.outcomes);
      const cats = new Set(outcomes.map((o) => o.category).filter(Boolean));
      const types = new Set(outcomes.map((o) => o.checkType));
      return { cats, types, coverage: run.pages.flatMap((p) => p.coverageEvents).map((c) => c.message) };
    };
    try {
      // Accessibility off: its findings and its tree read disappear; headers still reported.
      const noA11y = await scan('a11y-issues', { accessibility: false });
      expect(noA11y.cats.has('A11Y_VIOLATION')).toBe(false);
      expect(noA11y.types.has('Accessibility')).toBe(false);
      expect(noA11y.cats.has('SECURITY_HEADER')).toBe(true);
      const withA11y = await scan('a11y-issues');
      expect(withA11y.cats.has('A11Y_VIOLATION')).toBe(true);

      // Network off: no security-header or asset findings, and no network coverage note either.
      const noNet = await scan('network-issues', { network: false });
      expect(noNet.cats.has('SECURITY_HEADER')).toBe(false);
      expect(noNet.cats.has('NETWORK_BUDGET')).toBe(false);
      expect(noNet.coverage.join('|')).not.toMatch(/security-header|Network/i);

      // Browser issues off: CSP violation no longer surfaces, other groups still do.
      const noAudits = await scan('browser-issues', { browserIssues: false });
      expect(noAudits.cats.has('BROWSER_ISSUE')).toBe(false);
      expect(noAudits.types.has('PerformanceBudget')).toBe(true);
      expect((await scan('browser-issues')).cats.has('BROWSER_ISSUE')).toBe(true);

      // Everything off: no CDP-derived outcomes at all.
      const none = await scan('a11y-issues', { performance: false, browserIssues: false, network: false, accessibility: false });
      for (const t of ['PerformanceBudget', 'BrowserIssue', 'NetworkBudget', 'SecurityHeader', 'Accessibility']) {
        expect(none.types.has(t as never)).toBe(false);
      }
    } finally {
      await fixture.close();
    }
  });

  test('Deep scan reports Cumulative Layout Shift with the element that shifted most', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    const outcomesFor = async (route: string, diagnostics?: ScanRequest['diagnostics']) => {
      const run = await runDeepCrawl(
        {
          requestId: `e2e-deep-cls-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
          diagnostics,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      return run.pages.flatMap((p) => p.outcomes).filter((o) => o.ruleId === 'perf-layout-shift');
    };
    try {
      const shifty = await outcomesFor('layout-shift');
      console.log('CLS', JSON.stringify(shifty.map((o) => [o.status, o.severity, o.target, o.evidence.observed])));
      expect(shifty).toHaveLength(1);
      expect(shifty[0]).toMatchObject({ status: 'FAIL', category: 'PERFORMANCE_BUDGET' });
      expect(shifty[0]?.evidence.observed).toMatch(/^CLS \d/);
      // The tall block moved the most, so it is blamed rather than the small paragraph.
      expect(shifty[0]?.target).toBe('section[data-testid="shifted-block"]');

      const stable = await outcomesFor('about');
      expect(stable).toHaveLength(1);
      expect(stable[0]).toMatchObject({ status: 'PASS', target: 'document' });

      expect(await outcomesFor('layout-shift', { performance: false })).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  test('Deep failure simulation flags fragile pages, passes resilient and non-critical ones, and never reaches the server', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    const scan = async (route: string, resilience?: ScanRequest['resilience']) => {
      fixture.resetCounters();
      const run = await runDeepCrawl(
        {
          requestId: `e2e-deep-fault-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
          resilience,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const faultOutcomes = run.pages.flatMap((p) => p.outcomes).filter((o) => o.checkType === 'FaultInjection');
      return { run, faultOutcomes, coverage: [...run.coverageEvents, ...run.pages.flatMap((p) => p.coverageEvents)] };
    };
    const both = { faults: ['http_500', 'network_error'] as Array<'http_500' | 'network_error'> };
    try {
      // Off by default: no extra page loads, no fault findings, and the API is hit once.
      const off = await scan('fragile');
      expect(off.faultOutcomes).toEqual([]);
      expect(fixture.getCounters().productsApiHits).toBe(1);

      const fragile = await scan('fragile', both);
      const summary = fragile.faultOutcomes.map((o) => `${o.status}|${o.ruleId}|${o.severity ?? '-'}|${o.evidence.observed}`);
      console.log('FAULT fragile', JSON.stringify(summary));
      expect(fragile.faultOutcomes.every((o) => o.target === 'GET /api/products')).toBe(true);
      expect(summary.filter((t) => t.startsWith('FAIL|fault-exception|medium|When GET /api/products returns HTTP 500: possible problem, uncaught TypeError at /fragile:'))).toHaveLength(1);
      expect(summary.some((t) => /^FAIL\|fault-content-loss\|high\|When GET \/api\/products returns HTTP 500: possible problem, \d+% of the visible content disappeared and no error message appeared/.test(t))).toBe(true);
      expect(summary.some((t) => /^FAIL\|fault-content-loss\|high\|When GET \/api\/products fails with a network error/.test(t))).toBe(true);
      // Faulted requests are answered inside the browser: only the baseline visit reached the server.
      expect(fixture.getCounters().productsApiHits).toBe(1);

      // An empty 200 response breaks code that parses JSON without checking, and is handled by code that does.
      const withEmpty = { faults: ['empty_body'] as Array<'empty_body'> };
      const fragileEmpty = await scan('fragile', withEmpty);
      const emptySummary = fragileEmpty.faultOutcomes.map((o) => `${o.status}|${o.ruleId}|${o.evidence.observed}`);
      console.log('FAULT fragile empty', JSON.stringify(emptySummary));
      expect(emptySummary.some((t) => t.startsWith('FAIL|') && t.includes('When GET /api/products returns an empty response: possible problem'))).toBe(true);
      const resilientEmpty = await scan('resilient', withEmpty);
      expect(resilientEmpty.faultOutcomes.map((o) => [o.status, o.ruleId])).toEqual([['PASS', 'fault-handled']]);
      expect(fixture.getCounters().productsApiHits).toBe(1);

      const resilient = await scan('resilient', both);
      expect(resilient.faultOutcomes.map((o) => [o.status, o.ruleId])).toEqual([['PASS', 'fault-handled'], ['PASS', 'fault-handled']]);
      expect(resilient.faultOutcomes.every((o) => /showed an error message/.test(o.evidence.observed ?? ''))).toBe(true);

      // An app that only calls its API after a late script runs is still found and tested.
      const late = await scan('late-api', both);
      expect(late.faultOutcomes.length).toBeGreaterThan(0);
      expect(late.faultOutcomes.every((o) => o.target === 'GET /api/products')).toBe(true);
      expect(late.faultOutcomes.some((o) => o.status === 'FAIL')).toBe(true);

      const nonCritical = await scan('non-critical', both);
      expect(nonCritical.faultOutcomes.map((o) => o.status)).toEqual(['PASS', 'PASS']);
      expect(nonCritical.faultOutcomes.every((o) => o.target === 'GET /api/analytics')).toBe(true);

      // Same finding on several runs merges in the report; here: still read-only and in policy.
      const counters = fixture.getCounters();
      expect(counters.restrictedWrites).toBe(0);
      expect(counters.formSubmissions).toBe(0);
      expect(counters.bannedRouteHits).toBe(0);
      expect(JSON.stringify(fragile.run)).not.toContain('injected fault');
      expect(fragile.run.status).toBe('completed');
    } finally {
      await fixture.close();
    }
  });

  test('Deep slow-network pass flags a heavy page, passes a light one, is off by default and never writes', async () => {
    test.setTimeout(120_000);
    const fixture = await startScanFixtureServer({ port: 0 });
    const scan = async (route: string, throttling?: ScanRequest['throttling']) => {
      fixture.resetCounters();
      const started = Date.now();
      const run = await runDeepCrawl(
        {
          requestId: `e2e-deep-throttle-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
          throttling,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const outcomes = run.pages.flatMap((p) => p.outcomes).filter((o) => o.checkType === 'Throttling');
      return { run, outcomes, ms: Date.now() - started, coverage: [...run.coverageEvents, ...run.pages.flatMap((p) => p.coverageEvents)] };
    };
    const slow = { profiles: ['slow_4g'] as Array<'slow_4g'> };
    try {
      const off = await scan('heavy');
      expect(off.outcomes).toEqual([]);

      const heavy = await scan('heavy', slow);
      const summary = heavy.outcomes.map((o) => `${o.status}|${o.ruleId}|${o.severity ?? '-'}|${o.evidence.observed}`);
      console.log('THROTTLE heavy', heavy.ms, 'ms', JSON.stringify(summary), JSON.stringify(heavy.coverage.filter((c) => c.code.startsWith('throttling'))));
      expect(heavy.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'slow-load' && o.category === 'SLOW_NETWORK')).toBe(true);
      expect(summary.join('\n')).toContain('/assets/heavy-bundle.js');
      expect(summary.join('\n')).toContain('possible problem');
      expect(heavy.coverage.filter((c) => c.code.startsWith('throttling'))).toEqual([]);

      // The document cannot finish loading within the limit: a finding that names what was still loading, not a gap.
      const stuckDoc = await scan('slow-document', slow);
      const stuckSummary = stuckDoc.outcomes.map((o) => `${o.status}|${o.ruleId}|${o.severity ?? '-'}|${o.evidence.observed}`);
      console.log('THROTTLE document', stuckDoc.ms, 'ms', JSON.stringify(stuckSummary), JSON.stringify(stuckDoc.coverage.filter((c) => c.code.startsWith('throttling'))));
      expect(stuckDoc.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'slow-load')).toBe(true);
      expect(stuckSummary.join('\n')).toContain('was still loading after 15');
      expect(stuckSummary.join('\n')).toContain('waiting on /assets/oversized-bundle.js');
      expect(stuckDoc.coverage.filter((c) => c.code.startsWith('throttling'))).toEqual([]);

      // The content script is still downloading when the scan stops waiting: content missing and a spinner left.
      const spinner = await scan('slow-spinner', slow);
      const spinnerSummary = spinner.outcomes.map((o) => `${o.status}|${o.ruleId}|${o.severity ?? '-'}|${o.evidence.observed}`);
      console.log('THROTTLE spinner', spinner.ms, 'ms', JSON.stringify(spinnerSummary));
      expect(spinner.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'slow-stuck')).toBe(true);
      expect(spinner.outcomes.every((o) => o.checkType === 'Throttling' && o.pageUrl.endsWith('/slow-spinner'))).toBe(true);

      // A "taking longer than usual" notice that only appears on a slow load pushes the content down.
      const image = await scan('slow-banner', slow);
      const imageSummary = image.outcomes.map((o) => `${o.status}|${o.ruleId}|${o.target}|${o.evidence.observed}`);
      console.log('THROTTLE image', image.ms, 'ms', JSON.stringify(imageSummary));
      expect(image.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'slow-layout-shift')).toBe(true);
      expect(imageSummary.join('\n')).toContain('below-banner');
      expect(spinnerSummary.join('\n')).toContain('slowest: /assets/spinner-app.js (still loading)');

      const light = await scan('resilient', slow);
      expect(light.outcomes.map((o) => [o.status, o.ruleId])).toEqual([['PASS', 'slow-ok']]);

      const counters = fixture.getCounters();
      expect(counters.restrictedWrites).toBe(0);
      expect(counters.formSubmissions).toBe(0);
      expect(counters.bannedRouteHits).toBe(0);
      expect(heavy.run.status).toBe('completed');
    } finally {
      await fixture.close();
    }
  });

  test('Deep connection-loss pass flags fragile and blanking pages, passes aware and steady ones, is off by default and never writes', async () => {
    test.setTimeout(120_000);
    const fixture = await startScanFixtureServer({ port: 0 });
    const scan = async (route: string, checkOffline?: boolean, extra: Partial<ScanRequest> = {}) => {
      fixture.resetCounters();
      const run = await runDeepCrawl(
        {
          requestId: `e2e-deep-offline-${route}`,
          mode: 'deep',
          targetUrl: `${fixture.origin}/${route}`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 1,
          checkInteractions: false,
          checkOffline,
          ...extra,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const outcomes = run.pages.flatMap((p) => p.outcomes).filter((o) => o.checkType === 'ConnectionLoss');
      return { run, outcomes, summary: outcomes.map((o) => `${o.status}|${o.ruleId}|${o.severity ?? '-'}|${o.evidence.observed}`), coverage: [...run.coverageEvents, ...run.pages.flatMap((p) => p.coverageEvents)] };
    };
    try {
      const off = await scan('offline-fragile');
      expect(off.outcomes).toEqual([]);

      const fragile = await scan('offline-fragile', true);
      console.log('OFFLINE fragile', JSON.stringify(fragile.summary), JSON.stringify(fragile.coverage.filter((c) => c.code.startsWith('offline'))));
      expect(fragile.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'offline-exception' && o.category === 'OFFLINE_HANDLING')).toBe(true);
      expect(fragile.summary.join('\n')).toContain('When the connection is lost: possible problem, uncaught');

      const blank = await scan('offline-blank', true);
      console.log('OFFLINE blank', JSON.stringify(blank.summary));
      expect(blank.outcomes.some((o) => o.status === 'FAIL' && o.ruleId === 'offline-content-loss' && o.severity === 'high')).toBe(true);

      const aware = await scan('offline-aware', true);
      console.log('OFFLINE aware', JSON.stringify(aware.summary));
      expect(aware.outcomes.map((o) => [o.status, o.ruleId])).toEqual([['PASS', 'offline-handled']]);
      expect(aware.summary[0]).toContain('offline or error message');

      const steady = await scan('resilient', true);
      expect(steady.outcomes.map((o) => [o.status, o.ruleId])).toEqual([['PASS', 'offline-handled']]);
      expect(steady.summary[0]).toContain('stayed usable');

      // The connection is restored afterwards: another pass on the same run still loads pages.
      const both = await scan('offline-aware', true, { throttling: { profiles: ['slow_4g'] } });
      expect(both.outcomes.length).toBeGreaterThan(0);
      expect(both.run.pages.flatMap((p) => p.outcomes).some((o) => o.checkType === 'Throttling')).toBe(true);
      expect(both.coverage.filter((c) => c.code.startsWith('offline'))).toEqual([]);

      const counters = fixture.getCounters();
      expect(counters.restrictedWrites).toBe(0);
      expect(counters.formSubmissions).toBe(0);
      expect(counters.bannedRouteHits).toBe(0);
      expect(fragile.run.status).toBe('completed');
    } finally {
      await fixture.close();
    }
  });

  test('Deep crawler detects HTTP/runtime/domain/control findings, skips/restricts safely, enforces zero banned writes, and passes E-commerce/Banking/auth/redaction checks', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      // 1. Generic Deep crawl from `/` (15 pages covers all diagnostic routes on `/`)
      fixture.resetCounters();
      const genericReq: ScanRequest = {
        requestId: 'e2e-deep-generic',
        mode: 'deep',
        targetUrl: `${fixture.origin}/`,
        domainProfileId: 'generic',
        targetProfileId: 'local-fixture-generic',
        maxPages: 15,
        maxDepth: 3,
        checkInteractions: true,
      };
      const genericRun = await runDeepCrawl(genericReq, {
        extraAllowedOrigins: [fixture.origin],
        headless: true,
      });
      const genericReport = buildScanReport(genericRun);
      const genericJson = buildScanReportJson(genericReport);
      const genericMd = buildScanReportMarkdown(genericReport);

      expect(genericRun.status).toBe('completed');
      expect(genericReport.summary.inspectedPages).toBeGreaterThanOrEqual(8);

      // Distinct evidence for 404, 500, soft 404, auth redirect, redirect loop, page error, API 500, transport failure, dead button
      const allOutcomes = genericRun.pages.flatMap((p) => p.outcomes);
      expect(
        allOutcomes.some((o) => o.category === 'HTTP_ERROR' && o.evidence.statusCode === 404)
      ).toBe(true);
      expect(
        allOutcomes.some((o) => o.category === 'HTTP_ERROR' && o.evidence.statusCode === 500)
      ).toBe(true);
      expect(
        allOutcomes.some((o) => o.ruleId === 'soft-404-check' && o.status === 'FAIL')
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) => o.status === 'RESTRICTED' && (o.evidence.observed ?? '').includes('/login')
        )
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) =>
            o.category === 'HTTP_ERROR' &&
            /redirect/i.test(o.evidence.observed ?? '')
        )
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) =>
            o.category === 'CONSOLE_ERROR' &&
            o.evidence.observed === 'Uncaught page exception' &&
            o.evidence.errorClass === 'Error'
        )
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) =>
            o.category === 'HTTP_ERROR' &&
            /Transport failure/i.test(o.evidence.observed ?? '')
        )
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) =>
            o.ruleId === 'expected-ui-state:open-help-dialog' && o.status === 'PASS'
        )
      ).toBe(true);
      expect(
        allOutcomes.some(
          (o) =>
            o.ruleId === 'expected-ui-state:dead-action-probe' &&
            o.status === 'FAIL' &&
            o.category === 'DEAD_BUTTON'
        )
      ).toBe(true);
      expect(
        genericReport.coverageReasons.some((c) => c.code === 'ambiguous_selector')
      ).toBe(true);

      // Assert ZERO clicks and ZERO writes to restricted destinations
      const counters = fixture.getCounters();
      expect(counters.restrictedClicks).toBe(0);
      expect(counters.restrictedWrites).toBe(0);
      expect(counters.formSubmissions).toBe(0);
      expect(counters.bannedRouteHits).toBe(0);

      // Verify redaction across JSON and Markdown
      for (const secret of [
        'secret-query-value',
        'supersecret123',
        'hunter2',
        'alice@example.com',
        '4111222233334444',
        '987654321',
        'Example Person',
        'DEMO-42',
        'Simulated uncaught page exception',
      ]) {
        expect(genericJson).not.toContain(secret);
        expect(genericMd).not.toContain(secret);
      }

      // 2. Authenticated local storageState test on `/private` (cookie excluded from report)
      const authStatePath = path.join(os.tmpdir(), `bhramastra-auth-${Date.now()}.json`);
      await fs.writeFile(
        authStatePath,
        JSON.stringify({
          cookies: [
            {
              name: 'bhramastra_test_auth',
              value: 'authorized',
              domain: '127.0.0.1',
              path: '/',
              expires: -1,
              httpOnly: false,
              secure: false,
              sameSite: 'Lax',
            },
          ],
          origins: [],
        }),
        'utf8'
      );
      try {
        const authRun = await runDeepCrawl(
          {
            requestId: 'e2e-deep-auth',
            mode: 'deep',
            targetUrl: `${fixture.origin}/private`,
            domainProfileId: 'generic',
            targetProfileId: 'local-fixture-generic',
            maxPages: 1,
            maxDepth: 0,
          },
          {
            extraAllowedOrigins: [fixture.origin],
            storageStatePath: authStatePath,
            headless: true,
          }
        );
        expect(authRun.pages[0]?.responseStatus).toBe(200);
        expect(authRun.pages[0]?.inspectionScope).toBe('rendered_page');
        const authJson = JSON.stringify(buildScanReport(authRun));
        expect(authJson).not.toContain('bhramastra_test_auth');
        expect(authJson).not.toContain(authStatePath);
      } finally {
        await fs.unlink(authStatePath).catch(() => {});
      }

      // 3. E-commerce crawl ($0.00 valid, NaN invalid, broken product img, known/empty search pass, checkout zero writes)
      fixture.resetCounters();
      const ecomRun = await runDeepCrawl(
        {
          requestId: 'e2e-deep-ecom',
          mode: 'deep',
          targetUrl: `${fixture.origin}/ecommerce/catalog`,
          domainProfileId: 'ecommerce',
          targetProfileId: 'local-fixture-ecommerce',
          maxPages: 5,
          maxDepth: 2,
          checkInteractions: true,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const ecomOutcomes = ecomRun.pages.flatMap((p) => p.outcomes);
      expect(
        ecomOutcomes.some(
          (o) =>
            o.ruleId === 'ecommerce-price-valid' &&
            o.status === 'PASS' &&
            (o.evidence.observed ?? '').includes('$0.00')
        )
      ).toBe(true);
      expect(
        ecomOutcomes.some(
          (o) =>
            o.ruleId === 'ecommerce-price-valid' &&
            o.status === 'FAIL' &&
            o.category === 'DOMAIN_RULE_VIOLATION'
        )
      ).toBe(true);
      expect(
        ecomOutcomes.some(
          (o) => o.category === 'BROKEN_IMAGE' && o.severity === 'medium'
        )
      ).toBe(true);
      expect(
        ecomOutcomes.filter((o) => o.ruleId === 'ecommerce-search-expectation' && o.status === 'PASS')
      ).toHaveLength(2);
      expect(fixture.getCounters().restrictedWrites).toBe(0);

      // 4. Banking crawl (labelled vs placeholder-only input, unexpected 500 on /api/banking/rates, zero transfer writes)
      fixture.resetCounters();
      const bankRun = await runDeepCrawl(
        {
          requestId: 'e2e-deep-banking',
          mode: 'deep',
          targetUrl: `${fixture.origin}/banking/overview`,
          domainProfileId: 'banking',
          targetProfileId: 'local-fixture-banking',
          maxPages: 5,
          maxDepth: 2,
          checkInteractions: true,
        },
        { extraAllowedOrigins: [fixture.origin], headless: true }
      );
      const bankOutcomes = bankRun.pages.flatMap((p) => p.outcomes);
      expect(
        bankOutcomes.some(
          (o) =>
            o.ruleId === 'form-input-labelled' &&
            o.status === 'FAIL' &&
            o.target === '[data-testid="banking-unlabelled-input"]'
        )
      ).toBe(true);
      expect(
        bankOutcomes.some(
          (o) =>
            o.category === 'HTTP_ERROR' &&
            o.evidence.statusCode === 500 &&
            o.target.includes('/api/banking/rates')
        )
      ).toBe(true);
      expect(fixture.getCounters().restrictedWrites).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  test('Built CLI binary runs cleanly and enforces short-deadline partial output', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      const { stdout } = await execFileAsync('node', [
        CLI_BUNDLE_PATH,
        '--url',
        `${fixture.origin}/about`,
        '--domain',
        'generic',
        '--target',
        'local-fixture-generic',
        '--max-pages',
        '1',
        '--allowed-origin',
        fixture.origin,
      ]);
      const parsed = JSON.parse(stdout);
      expect(parsed.run.status).toBe('completed');
      expect(parsed.summary.inspectedPages).toBe(1);

      // Short deadline forces partial return cleanly
      const partialRun = await runDeepCrawl(
        {
          requestId: 'e2e-deadline-partial',
          mode: 'deep',
          targetUrl: `${fixture.origin}/bench/page-1`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 15,
          maxDepth: 4,
          checkInteractions: false,
        },
        {
          extraAllowedOrigins: [fixture.origin],
          deadlineMs: 750,
          headless: true,
        }
      );
      expect(partialRun.status).toBe('partial');
      expect(partialRun.terminalReason).toBe('deadline_exceeded');
      expect(partialRun.pages).toHaveLength(partialRun.progress.attemptedPages);
      expect(buildScanReport(partialRun).summary.unrecordedPages).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  test('Companion HTTP security, deduplication, cancellation, and extension Deep integration + restart recovery', async () => {
    const fixture = await startScanFixtureServer({ port: 4174 });
    let companion = await startScanCompanionServer({
      port: 0,
      headless: true,
    });

    const companionToken = companion.pairingToken;
    const { context, extensionId } = await launchExtensionContext();
    try {
      // 1. Validate companion auth/host/origin security directly
      const unauthRes = await fetch(`${companion.baseUrl}/v1/health`);
      expect(unauthRes.status).toBe(401);

      const evilOriginRes = await fetch(`${companion.baseUrl}/v1/health`, {
        headers: {
          Origin: 'https://evil.example.com',
          Authorization: `Bearer ${companionToken}`,
        },
      });
      expect(evilOriginRes.status).toBe(403);

      // Validate bad Host header over raw HTTP
      const badHostStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: companion.port,
            path: '/v1/health',
            method: 'GET',
            headers: {
              Host: 'evil.example.com',
              Authorization: `Bearer ${companionToken}`,
            },
          },
          (res) => resolve(res.statusCode ?? 0)
        );
        req.on('error', reject);
        req.end();
      });
      expect(badHostStatus).toBe(403);

      // Validate unconfigured external origin is rejected by default server policy
      const externalBlockedRes = await fetch(`${companion.baseUrl}/v1/scans`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${companionToken}`,
        },
        body: JSON.stringify({
          requestId: 'blocked-external-1',
          mode: 'deep',
          targetUrl: 'https://www.amazon.in/',
          domainProfileId: 'ecommerce',
          maxPages: 5,
          maxDepth: 2,
        }),
      });
      expect(externalBlockedRes.status).toBe(403);

      // Validate allowPublicReadonly still blocks private/metadata SSRF IPs while allowing configured extra origins in read-only mode
      const extraFixture = await startScanFixtureServer({ port: 0 });
      const readonlyCompanion = await startScanCompanionServer({
        port: 0,
        allowPublicReadonly: true,
        extraAllowedOrigins: [extraFixture.origin],
        headless: true,
      });
      try {
        expect(readonlyCompanion.pairingToken).not.toBe(companionToken);
        const ssrfRes = await fetch(`${readonlyCompanion.baseUrl}/v1/scans`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${readonlyCompanion.pairingToken}`,
          },
          body: JSON.stringify({
            requestId: 'ssrf-block-1',
            mode: 'deep',
            targetUrl: 'http://169.254.169.254/latest/meta-data',
            domainProfileId: 'generic',
            maxPages: 5,
            maxDepth: 1,
          }),
        });
        expect(ssrfRes.status).toBe(403);

        const readonlyStart = await fetch(`${readonlyCompanion.baseUrl}/v1/scans`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${readonlyCompanion.pairingToken}`,
          },
          body: JSON.stringify({
            requestId: 'readonly-seed-1',
            mode: 'deep',
            targetUrl: `${extraFixture.origin}/about`,
            domainProfileId: 'generic',
            maxPages: 1,
            maxDepth: 0,
          }),
        });
        expect(readonlyStart.status).toBe(202);
      } finally {
        await readonlyCompanion.close();
        await extraFixture.close();
      }

      // Validate requestId deduplication on POST /v1/scans
      const scanReqBody = {
        requestId: 'dedupe-req-1',
        mode: 'deep',
        targetUrl: `${fixture.origin}/bench/page-1`,
        domainProfileId: 'generic',
        targetProfileId: 'local-fixture-generic',
        maxPages: 5,
        maxDepth: 3,
      };
      const start1 = await fetch(`${companion.baseUrl}/v1/scans`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${companionToken}`,
        },
        body: JSON.stringify(scanReqBody),
      });
      expect(start1.status).toBe(202);
      const start1Json = (await start1.json()) as { runId: string };

      const start2 = await fetch(`${companion.baseUrl}/v1/scans`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${companionToken}`,
        },
        body: JSON.stringify(scanReqBody),
      });
      expect(start2.status).toBe(202);
      const start2Json = (await start2.json()) as { runId: string };
      expect(start2Json.runId).toBe(start1Json.runId);

      // Cancel and verify idempotency
      const cancel1 = await fetch(
        `${companion.baseUrl}/v1/scans/${start1Json.runId}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${companionToken}` },
        }
      );
      expect(cancel1.status).toBe(200);
      const cancel1Json = (await cancel1.json()) as { snapshot: { status: string } };
      expect(cancel1Json.snapshot.status).toBe('cancelled');

      const cancel2 = await fetch(
        `${companion.baseUrl}/v1/scans/${start1Json.runId}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${companionToken}` },
        }
      );
      expect(cancel2.status).toBe(200);
      const cancel2Json = (await cancel2.json()) as { snapshot: { status: string } };
      expect(cancel2Json.snapshot.status).toBe('cancelled');

      // 2. Drive Deep scan from production sidepanel.html through worker -> companion
      const pages = context.pages();
      const targetTab = pages[0] ?? (await context.newPage());
      await targetTab.goto(`${fixture.origin}/bench/page-1`, {
        waitUntil: 'domcontentloaded',
      });

      const panel = await openSidePanelPopup(context, 420);
      await panel.getByTestId('tab-scan').click();
      await panel.getByTestId('scan-mode-deep').click();
      await panel.getByTestId('companion-settings-toggle').click();
      await panel.getByLabel('Loopback companion URL').fill(companion.baseUrl);
      await panel.getByLabel('Pairing token').fill(companionToken);
      await panel.getByTestId('save-companion-settings-btn').click();
      await expect(panel.getByTestId('companion-status-text')).toHaveText(
        /Companion ready/i,
        { timeout: 5000 }
      );
      const otherExtension = await fetch(`${companion.baseUrl}/v1/health`, {
        headers: {
          Origin: `chrome-extension://${extensionId === 'a'.repeat(32) ? 'b'.repeat(32) : 'a'.repeat(32)}`,
          Authorization: `Bearer ${companionToken}`,
        },
      });
      expect(otherExtension.status).toBe(403);
      await panel.getByTestId('scan-target-url-input').fill(`${fixture.origin}/bench/page-1`);
      {
        const advanced = panel.getByTestId('scan-advanced-toggle');
        if ((await advanced.getAttribute('aria-expanded')) === 'false') await advanced.click();
      }
      await panel.getByTestId('scan-target-profile-select').click();
      await panel.getByTestId('scan-target-profile-select-option-local-fixture-generic').click();
      await panel.getByTestId('deep-page-limit-select').click();
      await panel.getByTestId('deep-page-limit-select-option-5').click();
      await panel.getByTestId('start-scan-btn').click();

      await expect(panel.getByTestId('scan-status-badge')).toHaveText(/completed/i, {
        timeout: 20_000,
      });
      await expect(panel.getByTestId('summary-inspected-pages')).toHaveText('5');
      const pageResults = panel.getByTestId('scan-page-result');
      await expect(pageResults).toHaveCount(5);
      await expect(pageResults.first().getByTestId('scan-check-result').filter({ hasText: 'Document navigation' }))
        .toContainText('PASS');
      await expect(pageResults.nth(1).locator('summary')).toContainText('/bench/');

      // 3. Companion restart recovery: start a 15-page run, restart companion mid-flight, reopen panel -> interrupted
      await panel.getByTestId('deep-page-limit-select').click();
      await panel.getByTestId('deep-page-limit-select-option-15').click();
      await panel.getByTestId('start-scan-btn').click();
      await expect(panel.getByTestId('scan-status-badge')).toHaveText(/queued|running/i, {
        timeout: 5000,
      });
      await companion.close();
      companion = await startScanCompanionServer({
        port: companion.port,
        pairingToken: companionToken,
        allowedExtensionOrigin: `chrome-extension://${extensionId}`,
        headless: true,
      });

      await panel.reload();
      await panel.getByTestId('tab-scan').click();
      await expect(panel.getByTestId('scan-status-badge')).toHaveText(/interrupted/i, {
        timeout: 8000,
      });
      await expect(panel.getByTestId('scan-partial-badge')).toBeVisible();
    } finally {
      await context.close();
      await companion.close();
      await fixture.close();
    }
  });

  test('15-page Deep reference fixture benchmark finishes within 60s target', async () => {
    test.setTimeout(90_000);
    const fixture = await startScanFixtureServer({ port: 0 });
    try {
      const startedAt = Date.now();
      const run = await runDeepCrawl(
        {
          requestId: 'e2e-bench-15',
          mode: 'deep',
          targetUrl: `${fixture.origin}/bench/page-1`,
          domainProfileId: 'generic',
          targetProfileId: 'local-fixture-generic',
          maxPages: 15,
          maxDepth: 4,
          checkInteractions: false,
        },
        {
          extraAllowedOrigins: [fixture.origin],
          headless: true,
        }
      );
      const report = buildScanReport(run);
      const jsonOut = buildScanReportJson(report);
      const totalMs = Date.now() - startedAt;

      expect(run.status).toBe('completed');
      expect(report.summary.inspectedPages).toBe(15);
      expect(jsonOut.length).toBeGreaterThan(200);
      expect(totalMs).toBeLessThan(60_000);
      console.log(`15-page Deep benchmark completed in ${totalMs}ms (budget: 60000ms)`);
    } finally {
      await fixture.close();
    }
  });
});
