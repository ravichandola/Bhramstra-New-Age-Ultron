import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { runDeepCrawl } from '../server/scan/crawler';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

async function startFixtureSite() {
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    if (reqUrl === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(
        'function renderReady(){ let acc = 0; for (let i = 0; i < 600000; i++) acc += Math.sqrt(i); document.body.dataset.ready = String(Math.round(acc)); } function deadCode(){ return 42; } renderReady();'
      );
      return;
    }
    if (reqUrl === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end('main { padding: 16px; } .unused-banner { display: none; }');
      return;
    }
    if (reqUrl === '/about') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self';",
      });
      res.end(
        '<!doctype html><html><head><link rel="stylesheet" href="/styles.css" /></head><body><main><h1>About Bhramastra</h1><p>Second page for multi-page crawl.</p></main><script src="/app.js"></script></body></html>'
      );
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
          <main>
            <h1>Home Storefront</h1>
            <p>Primary hero block for LCP and FCP measurement.</p>
            <a href="/about">About</a>
          </main>
          <script src="/app.js"></script>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    seedUrl: `http://127.0.0.1:${port}/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('live built extension runs zero-setup Deep Scan and displays Web Vitals + ClientPerf in Scan and Metrics tabs', async () => {
  const site = await startFixtureSite();
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  try {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }
    const extensionId = serviceWorker.url().split('/')[2] ?? '';
    expect(extensionId).toMatch(/^[a-p]{32}$/);

    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 820 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(panel.getByTestId('bhramastra-panel')).toBeVisible();
    console.log('[E2E] panel opened');

    await panel.getByTestId('tab-scan').click();
    await panel.getByTestId('scan-mode-deep').click();
    console.log('[E2E] switched to deep mode');
    await expect(panel.getByTestId('companion-status-text')).toHaveText(
      /Deep Scan ready \(Browser-native\)|Playwright companion ready/
    );
    console.log('[E2E] status text ready');

    await panel.getByTestId('scan-target-url-input').fill(site.seedUrl);
    await panel.getByTestId('start-scan-btn').click();
    console.log('[E2E] clicked start scan');

    await expect(panel.getByTestId('scan-progress-card')).toBeVisible({ timeout: 10_000 });
    for (let i = 0; i < 15; i += 1) {
      const statusText = await panel.getByTestId('scan-status-badge').textContent();
      const progressText = await panel.getByTestId('scan-progress-card').textContent();
      console.log(`[E2E] poll ${i}:`, statusText, '->', progressText);
      if (statusText && /^(completed|partial|failed|cancelled)$/i.test(statusText.trim())) {
        break;
      }
      await panel.waitForTimeout(1000);
    }
    await expect(panel.getByTestId('scan-status-badge')).toHaveText(/completed/i, {
      timeout: 5_000,
    });
    console.log('[E2E] scan finished, report text:', await panel.getByTestId('scan-report-view').textContent());

    const stripCount = await panel.getByTestId('scan-page-vitals-strip').count();
    console.log('[E2E] scan-page-vitals-strip count:', stripCount);
    const scanStrip = await panel
      .getByTestId('scan-page-vitals-strip')
      .first()
      .textContent();
    expect(scanStrip).toMatch(/LCP \d+ ms/);
    expect(scanStrip).toMatch(/FCP \d+ ms/);
    expect(scanStrip).toMatch(/TTFB \d+ ms/);
    expect(scanStrip).toMatch(/TBT \d+ ms/);
    expect(scanStrip).toMatch(/Nodes \d+/);

    await panel.getByTestId('tab-metrics').click();
    await panel.getByTestId('metrics-source-deepscan').click();

    const lcpText = await panel.getByTestId('vital-p75-LCP').textContent();
    const fcpText = await panel.getByTestId('vital-p75-FCP').textContent();
    const ttfbText = await panel.getByTestId('vital-p75-TTFB').textContent();
    const clsText = await panel.getByTestId('vital-p75-CLS').textContent();
    const lcpSamples = await panel.getByTestId('vital-samples-LCP').textContent();

    expect(lcpText).toMatch(/\d+ ms/);
    expect(fcpText).toMatch(/\d+ ms/);
    expect(ttfbText).toMatch(/\d+ ms/);
    expect(clsText).not.toBe('N/A');
    expect(lcpSamples).toMatch(/[1-9]\d* sample/);

    await expect(panel.getByTestId('client-perf-panel')).toBeVisible();
    const perfSource = await panel.getByTestId('client-perf-source').textContent();
    const navText = await panel.getByTestId('perf-nav-card').textContent();
    const netText = await panel.getByTestId('perf-network-card').textContent();
    const cpuText = await panel.getByTestId('perf-cpu-card').textContent();
    const domText = await panel.getByTestId('perf-dom-card').textContent();
    const memText = await panel.getByTestId('perf-memory-card').textContent();
    const covText = await panel.getByTestId('perf-coverage-card').textContent();
    // Hot functions sit behind the "Functions" toggle (Scripts is the default view).
    await panel.getByTestId('perf-cpu-profile-card').locator('summary').click();
    await panel.getByTestId('perf-cpu-profile-card').getByRole('button', { name: /^Functions/ }).click();
    const cpuProfileText = await panel.getByTestId('perf-cpu-profile-card').textContent();

    expect(perfSource).toBe('CDP + Browser');
    expect(navText).not.toContain('DCLN/A');
    expect(netText).toMatch(/Requests\s*[1-9]/);
    expect(cpuText).toMatch(/TBT\s*\d+/);
    expect(cpuText).toMatch(/Script\s*\d+/);
    expect(domText).toMatch(/DOM Nodes\s*[1-9]/);
    expect(domText).toMatch(/Listeners\s*[1-9]/);
    expect(domText).toMatch(/Layouts\s*[1-9]/);
    expect(memText).toMatch(/Used\s*\d+\.\d+ MB/);
    expect(covText).toMatch(/Unused JS\s*N\/A \(Playwright only\)/);
    expect(covText).toMatch(/Unused CSS\s*\d+(\.\d+)?%/);
    expect(cpuProfileText).toContain('Where JavaScript Spent Time (CPU)');
    expect(cpuProfileText).toContain('renderReady');

    console.log('LIVE EXTENSION DEEP SCAN OUTPUT:', {
      scanStrip,
      lcpText,
      fcpText,
      ttfbText,
      clsText,
      lcpSamples,
      perfSource,
      navText,
      netText,
      cpuText,
      domText,
      memText,
      covText,
      cpuProfileText,
    });
  } finally {
    await context.close();
    await site.close();
  }
});

test('Playwright CDP Deep Scan captures full CPU, Layout, Memory, and JS/CSS coverage metrics', async () => {
  const site = await startFixtureSite();
  try {
    const run = await runDeepCrawl(
      {
        requestId: 'cdp-live-verify',
        mode: 'deep',
        targetUrl: site.seedUrl,
        domainProfileId: 'generic',
        maxPages: 5,
        maxDepth: 1,
        checkInteractions: false,
      },
      {
        allowReadonlySeedTarget: true,
        extraAllowedOrigins: [site.origin],
      }
    );

    const perf = run.pages[0]?.vitals?.clientPerf;
    expect(perf?.source).toBe('cdp');
    expect(perf?.dom?.domNodes).toBeGreaterThan(0);
    expect(perf?.cpuRendering?.layoutCount).toBeGreaterThanOrEqual(1);
    expect(perf?.cpuRendering?.scriptDurationMs).toBeGreaterThanOrEqual(0);
    expect(perf?.memory?.jsHeapUsedBytes).toBeGreaterThan(0);
    expect(perf?.coverage?.unusedJsBytes).toBeGreaterThan(0);
    expect(perf?.coverage?.unusedCssBytes).toBeGreaterThan(0);
    expect(perf?.cpuProfile?.sampleCount).toBeGreaterThan(0);
    expect(perf?.cpuProfile?.hotFunctions.some((f) => f.functionName === 'renderReady')).toBe(true);

    console.log('LIVE CDP DEEP SCAN OUTPUT:', {
      vitals: {
        LCP: run.pages[0]?.vitals?.lcp?.value,
        FCP: run.pages[0]?.vitals?.fcp?.value,
        CLS: run.pages[0]?.vitals?.cls?.value,
        TTFB: run.pages[0]?.vitals?.ttfb?.value,
      },
      clientPerf: perf,
    });
  } finally {
    await site.close();
  }
});
