import http from 'node:http';
import { expect, test } from '@playwright/test';
import { chromium } from 'playwright';
import { runDeepCrawl } from '../server/scan/crawler';
import { PlaywrightCollectorInjector } from '../src/collector/playwrightInjector';
import { buildPageVitalsFromSnapshot } from '../src/collector/stepVitalsWindow';
import {
  buildVitalsCollectorScript,
  VITALS_COLLECTOR_SNAPSHOT_KEY,
  type VitalsPageSnapshot,
} from '../src/collector/vitalsCollector';

test('PlaywrightCollectorInjector captures LCP, FCP, CLS, and TTFB under strict CSP blocking unsafe-eval', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; script-src 'self';",
    });
    res.end(`<!doctype html>
      <html>
        <head><title>CSP Vitals Test</title></head>
        <body>
          <main>
            <h1 id="hero-heading">Welcome to CSP Strict Store</h1>
            <p>Large hero content block for LCP and FCP measurement.</p>
          </main>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/store`;

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const injector = new PlaywrightCollectorInjector(context);
    await injector.injectBeforeLoad(buildVitalsCollectorScript());

    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(250);

    const snapshot = (await page.evaluate((key: string) => {
      const win = window as unknown as Record<string, unknown>;
      const flusher = win.__bhramastraFlushVitals;
      if (typeof flusher === 'function') {
        return (flusher as () => unknown)();
      }
      return win[key] ?? null;
    }, VITALS_COLLECTOR_SNAPSHOT_KEY)) as VitalsPageSnapshot | null;

    const pageVitals = buildPageVitalsFromSnapshot('page-1', url, snapshot);
    expect(pageVitals).toBeDefined();
    expect(pageVitals?.ttfb?.value).toBeGreaterThanOrEqual(0);
    expect(pageVitals?.fcp?.value).toBeGreaterThanOrEqual(0);
    expect(pageVitals?.lcp?.value).toBeGreaterThanOrEqual(0);
    expect(pageVitals?.cls?.value).toBe(0);
    expect(pageVitals?.overallRating).toBe('good');
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('runDeepCrawl attaches PageVitalsRecord and CDP clientPerf to crawled pages', async () => {
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    if (reqUrl === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(
        'function usedFn(){ return 1; } function unusedFn(){ return 2; } document.getElementById("title").dataset.ready = String(usedFn());'
      );
      return;
    }
    if (reqUrl === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end('h1 { color: #111; } .unused-rule { display: none; }');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self';",
    });
    res.end(`<!doctype html>
      <html>
        <head><link rel="stylesheet" href="/styles.css" /></head>
        <body>
          <h1 id="title">Deep Crawl Vitals Seed</h1>
          <script src="/app.js"></script>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const seedUrl = `http://127.0.0.1:${port}/`;

  try {
    const run = await runDeepCrawl(
      {
        requestId: 'test-deep-vitals',
        mode: 'deep',
        targetUrl: seedUrl,
        domainProfileId: 'generic',
        maxPages: 5,
        maxDepth: 1,
        checkInteractions: false,
      },
      {
        allowReadonlySeedTarget: true,
        extraAllowedOrigins: [`http://127.0.0.1:${port}`],
      }
    );

    expect(run.pages.length).toBeGreaterThanOrEqual(1);
    const inspected = run.pages.filter((p) => p.inspectionScope === 'rendered_page');
    expect(inspected.length).toBeGreaterThanOrEqual(1);
    for (const page of inspected) {
      expect(page.vitals).toBeDefined();
      expect(page.vitals?.ttfb?.value).toBeGreaterThanOrEqual(0);
      expect(page.vitals?.fcp?.value).toBeGreaterThanOrEqual(0);
      expect(page.vitals?.lcp?.value).toBeGreaterThanOrEqual(0);
      expect(page.vitals?.cls?.value).toBe(0);
      expect(page.vitals?.clientPerf?.source).toBe('cdp');
      expect(page.vitals?.clientPerf?.navigation?.domContentLoadedMs).toBeGreaterThanOrEqual(0);
      expect(page.vitals?.clientPerf?.network?.totalRequests).toBeGreaterThanOrEqual(3);
      expect(page.vitals?.clientPerf?.dom?.domNodes).toBeGreaterThan(0);
      expect(page.vitals?.clientPerf?.cpuRendering?.layoutCount).toBeGreaterThanOrEqual(1);
      expect(page.vitals?.clientPerf?.memory?.jsHeapUsedBytes).toBeGreaterThan(0);
      expect(page.vitals?.clientPerf?.coverage?.totalJsBytes).toBeGreaterThan(0);
      expect(page.vitals?.clientPerf?.coverage?.totalCssBytes).toBeGreaterThan(0);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
