import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanReportPage } from '../../../scan/contracts';
import * as exportService from '../../../services/exportService';
import { clearSessionDatabase, clearSessionRunsHistory } from '../../../storage/db';
import { useScanStore } from '../../../store/useScanStore';
import { useSessionStore } from '../../../store/useSessionStore';
import type { RecordingRunSnapshot, RecordingSession } from '../../../types/session';
import { ScanPageResults } from '../../scan/ScanPageResults';
import { MetricsTab } from '../MetricsTab';
import { rateMetric } from '../metricsUtils';
import type { StepVitalsRecord } from '../webVitalsTypes';

function makeStepVital(
  stepOrder: number,
  opts: {
    stepId?: string;
    label?: string;
    nav?: StepVitalsRecord['navigationType'];
    lcp?: number | null;
    inp?: number;
    cls?: number;
  } = {}
): StepVitalsRecord {
  const nav = opts.nav ?? 'navigate';
  const lcpVal = opts.lcp === undefined ? (nav === 'spa-soft' ? null : 1800) : opts.lcp;
  const inpVal = opts.inp ?? 110;
  const clsVal = opts.cls ?? 0.04;
  const lcpRating = lcpVal !== null ? rateMetric('LCP', lcpVal) : null;
  const inpRating = rateMetric('INP', inpVal);
  const clsRating = rateMetric('CLS', clsVal);
  const overall =
    lcpRating === 'poor' || inpRating === 'poor' || clsRating === 'poor'
      ? 'poor'
      : lcpRating === 'needs-improvement' ||
          inpRating === 'needs-improvement' ||
          clsRating === 'needs-improvement'
        ? 'needs-improvement'
        : 'good';

  return {
    stepId: opts.stepId ?? `step-${stepOrder}`,
    stepOrder,
    stepLabel: opts.label ?? `Action ${stepOrder}`,
    pageUrl: `https://qa.example.com/step-${stepOrder}`,
    pagePathname: `/step-${stepOrder}`,
    navigationType: nav,
    settleWindowMs: 500,
    lcp:
      lcpVal !== null && lcpRating
        ? {
            name: 'LCP',
            value: lcpVal,
            rating: lcpRating,
            navigationType: nav,
            timestamp: 1000,
            attribution: { target: 'img.hero-banner', loadState: 'complete' },
          }
        : null,
    inp: inpRating
      ? {
          name: 'INP',
          value: inpVal,
          rating: inpRating,
          navigationType: nav,
          timestamp: 1100,
          attribution: { target: 'button#checkout', eventType: 'click' },
        }
      : null,
    cls: clsRating
      ? {
          name: 'CLS',
          value: clsVal,
          rating: clsRating,
          navigationType: nav,
          timestamp: 1200,
        }
      : null,
    fcp:
      nav === 'spa-soft'
        ? null
        : {
            name: 'FCP',
            value: 900,
            rating: 'good',
            navigationType: nav,
            timestamp: 800,
          },
    ttfb:
      nav === 'spa-soft'
        ? null
        : {
            name: 'TTFB',
            value: 300,
            rating: 'good',
            navigationType: nav,
            timestamp: 500,
          },
    longTasks: { count: 1, totalDurationMs: 74, maxDurationMs: 74 },
    overallRating: overall,
    capturedAt: 1000 + stepOrder * 1000,
  };
}

describe('Phase 5, 6, 7, 8 UI: MetricsTab and ScanPageResults', () => {
  beforeEach(async () => {
    await clearSessionDatabase();
    await clearSessionRunsHistory();
    useSessionStore.setState({
      session: null,
      actions: [],
      checkpoints: [],
      stepVitals: [],
      runHistory: [],
    });
    useScanStore.setState({ activeRun: null, report: null, metricsFocusPageId: null });
  });

  it('renders p75 cards with sample counts, filters, detail drawer, comparison deltas, and export triggers', async () => {
    const user = userEvent.setup();
    const downloadSpy = vi
      .spyOn(exportService, 'downloadFile')
      .mockResolvedValue(undefined);

    const currentSteps: StepVitalsRecord[] = [
      makeStepVital(1, { stepId: 'c1', label: 'Load Orders', nav: 'navigate', lcp: 2800, inp: 140 }),
      makeStepVital(2, { stepId: 'c2', label: 'Filter Pending', nav: 'spa-soft', inp: 260 }),
      makeStepVital(3, { stepId: 'c3', label: 'New Added Step', nav: 'spa-soft', inp: 90 }),
    ];

    const baselineSteps: StepVitalsRecord[] = [
      makeStepVital(1, { stepId: 'b1', label: 'Load Orders', nav: 'navigate', lcp: 1700, inp: 120 }),
      makeStepVital(2, { stepId: 'b2', label: 'Filter Pending', nav: 'spa-soft', inp: 140 }),
      makeStepVital(4, { stepId: 'b4', label: 'Removed Old Step', nav: 'spa-soft', inp: 100 }),
    ];

    const session: RecordingSession = {
      id: 'sess-current-1',
      targetId: 'qa',
      targetLabel: 'QA',
      origin: 'qa.example.com',
      entryRoute: '/orders',
      status: 'stopped',
      collector: 'Stopped',
      startedAt: 2_000_000,
      stoppedAt: 2_060_000,
      segments: [{ id: 'seg1', startedAt: 2_000_000, endedAt: 2_060_000 }],
      gaps: [],
      stepVitals: currentSteps,
    };

    const baselineRun: RecordingRunSnapshot = {
      id: 'sess-base-0',
      targetId: 'qa',
      targetLabel: 'QA',
      origin: 'qa.example.com',
      entryRoute: '/orders',
      startedAt: 1_000_000,
      stoppedAt: 1_060_000,
      session: { ...session, id: 'sess-base-0', startedAt: 1_000_000, stepVitals: baselineSteps },
      actions: [],
      checkpoints: [],
      stepVitals: baselineSteps,
    };

    useSessionStore.setState({
      session,
      actions: [],
      checkpoints: [],
      stepVitals: currentSteps,
      runHistory: [baselineRun],
      activeDurationMs: 60_000,
      hydrated: true,
    });

    render(<MetricsTab />);

    // Summary p75 + sample counts (Criterion 9)
    expect(screen.getByTestId('vital-p75-LCP')).toHaveTextContent('2800 ms');
    expect(screen.getByTestId('vital-samples-LCP')).toHaveTextContent('1 sample');
    expect(screen.getByTestId('vital-samples-INP')).toHaveTextContent('3 samples');

    expect(screen.queryByTestId('vitals-row-c1')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Details' }));
    // Per-step table + filters
    expect(screen.getByTestId('vitals-row-c1')).toBeInTheDocument();
    expect(screen.getByTestId('vitals-row-c2')).toBeInTheDocument();

    await user.click(screen.getByTestId('vitals-nav-filter'));
    await user.click(screen.getByTestId('vitals-nav-filter-option-spa'));
    expect(screen.queryByTestId('vitals-row-c1')).not.toBeInTheDocument();
    expect(screen.getByTestId('vitals-row-c2')).toBeInTheDocument();

    await user.click(screen.getByTestId('vitals-nav-filter'));
    await user.click(screen.getByTestId('vitals-nav-filter-option-all'));
    await user.click(screen.getByTestId('vitals-row-c1'));

    // Detail drawer shows attribution and long tasks
    const drawer = screen.getByTestId('vitals-detail-drawer');
    expect(drawer).toHaveTextContent('img.hero-banner');
    expect(drawer).toHaveTextContent('74 ms');

    // Run-to-run comparison shows delta table, regression, new/removed, and noise note (Criteria 11 & 12)
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    const compare = screen.getByTestId('vitals-compare-section');
    expect(compare).toHaveTextContent('noise possible');
    expect(within(compare).getByTestId('compare-status-new')).toHaveTextContent('new');
    expect(within(compare).getByTestId('compare-status-removed')).toHaveTextContent('removed');
    expect(within(compare).getAllByTestId('compare-trend-regressed').length).toBeGreaterThan(0);
    const baselineSelector = within(compare).getByTestId('compare-baseline-select') as HTMLElement;
    const currentSelector = within(compare).getByTestId('compare-current-select') as HTMLElement;
    const valueOf = (el: HTMLElement) => el.getAttribute('data-value');
    const baselineBeforeSwap = valueOf(baselineSelector);
    const currentBeforeSwap = valueOf(currentSelector);
    await user.click(within(compare).getByRole('button', { name: 'Swap runs' }));
    expect(valueOf(baselineSelector)).toBe(currentBeforeSwap);
    expect(valueOf(currentSelector)).toBe(baselineBeforeSwap);
    await user.click(within(compare).getByRole('button', { name: 'Swap runs' }));
    await user.click(within(compare).getByRole('button', { name: 'regressed' }));
    expect(within(compare).queryByTestId('compare-status-new')).not.toBeInTheDocument();
    expect(within(compare).getAllByTestId('compare-trend-regressed').length).toBeGreaterThan(0);
    await user.click(within(compare).getByRole('button', { name: 'all' }));


    // Export triggers (Criterion 13)
    await user.click(screen.getByTestId('export-vitals-csv'));
    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('.csv'),
      expect.stringContaining('step,page,navType,LCP,INP,CLS,FCP,TTFB,rating,longTasks'),
      'text/csv;charset=utf-8'
    );

    await user.click(screen.getByTestId('export-compare-csv'));
    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('compare'),
      expect.stringContaining('LCP_baseline'),
      'text/csv;charset=utf-8'
    );

    downloadSpy.mockRestore();
  });

  it('displays Web Vitals rating and strip in Deep Scan ScanPageResults (Criterion 14)', () => {
    const pages: ScanReportPage[] = [
      {
        pageId: 'page-1',
        displayUrl: 'https://example.com/',
        kind: 'page',
        depth: 0,
        responseStatus: 200,
        inspectionScope: 'rendered_page',
        durationMs: 320,
        startedAt: 1000,
        outcomes: [],
        coverageEvents: [],
        checkCounts: { PASS: 2, FAIL: 0, SKIPPED: 0, RESTRICTED: 0 },
        vitals: {
          pageId: 'page-1',
          pageUrl: 'https://example.com/',
          pathname: '/',
          navigationType: 'navigate',
          lcp: { name: 'LCP', value: 2900, rating: 'needs-improvement', navigationType: 'navigate', timestamp: 1000 },
          inp: { name: 'INP', value: 110, rating: 'good', navigationType: 'navigate', timestamp: 1000 },
          cls: { name: 'CLS', value: 0.03, rating: 'good', navigationType: 'navigate', timestamp: 1000 },
          longTasks: { count: 1, totalDurationMs: 74, maxDurationMs: 74 },
          clientPerf: {
            source: 'cdp',
            navigation: {
              redirectMs: 0,
              dnsLookupMs: 12,
              tcpConnectMs: 18,
              tlsHandshakeMs: 24,
              ttfbMs: 300,
              responseDownloadMs: 45,
              domInteractiveMs: 850,
              domContentLoadedMs: 920,
              loadEventMs: 1450,
            },
            network: {
              totalRequests: 14,
              cachedRequests: 2,
              transferBytes: 128000,
              decodedBodyBytes: 310000,
            },
            dom: { domNodes: 420, jsEventListeners: 36 },
            cpuRendering: {
              tbtMs: 24,
              fpMs: 780,
              layoutCount: 8,
              layoutDurationMs: 15.2,
              recalcStyleCount: 14,
              recalcStyleDurationMs: 9.4,
              scriptDurationMs: 120.5,
              v8CompileDurationMs: 18.3,
              taskDurationMs: 195.2,
            },
            memory: { jsHeapUsedBytes: 12 * 1024 * 1024, jsHeapTotalBytes: 24 * 1024 * 1024 },
            coverage: {
              unusedJsBytes: 40960,
              totalJsBytes: 102400,
              unusedCssBytes: 8192,
              totalCssBytes: 16384,
            },
          },
          overallRating: 'needs-improvement',
          capturedAt: 1000,
        },
      },
    ];

    render(<ScanPageResults pages={pages} />);
    expect(screen.getByTestId('scan-page-vitals-rating')).toHaveTextContent('Needs improvement');
    expect(screen.getByTestId('scan-page-vitals-strip')).toHaveTextContent('LCP 2900 ms');
    expect(screen.getByTestId('scan-page-vitals-strip')).toHaveTextContent('TBT 24 ms');
    expect(screen.getByTestId('scan-page-vitals-strip')).toHaveTextContent('Nodes 420');
    // Detailed 7-card ClientPerfPanel stays in Metrics (not duplicated in Scan)
    expect(screen.queryByTestId('client-perf-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('view-page-perf-metrics')).toBeInTheDocument();
  });

  it('renders ClientPerfPanel breakdown cards for Navigation, Network, CPU/TBT, DOM, Memory, and Coverage', async () => {
    const user = userEvent.setup();
    useScanStore.setState({
      activeRun: {
        schemaVersion: 1,
        runId: 'deep-client-perf-1',
        requestId: 'req-1',
        mode: 'deep',
        sanitizedTarget: 'https://example.com/',
        origin: 'https://example.com',
        domainProfileId: 'generic',
        domainProfileVersion: '1.0.0',
        status: 'completed',
        sequence: 2,
        startedAt: 1000,
        updatedAt: 2000,
        deadlineAt: 50000,
        finishedAt: 2000,
        progress: { attemptedPages: 1, maxPages: 1, probedLinks: 0, maxLinkProbes: 0, currentCheck: 'Done' },
        pages: [
          {
            pageId: 'page-1',
            displayUrl: 'https://example.com/',
            depth: 0,
            responseStatus: 200,
            inspectionScope: 'rendered_page',
            durationMs: 400,
            startedAt: 1000,
            outcomes: [],
            coverageEvents: [],
            vitals: {
              pageId: 'page-1',
              pageUrl: 'https://example.com/',
              pathname: '/',
              navigationType: 'navigate',
              lcp: { name: 'LCP', value: 1800, rating: 'good', navigationType: 'navigate', timestamp: 1000 },
              cls: { name: 'CLS', value: 0, rating: 'good', navigationType: 'navigate', timestamp: 1000 },
              overallRating: 'good',
              capturedAt: 1000,
              clientPerf: {
                source: 'cdp',
                navigation: {
                  redirectMs: 0,
                  dnsLookupMs: 10,
                  tcpConnectMs: 15,
                  tlsHandshakeMs: 20,
                  ttfbMs: 220,
                  responseDownloadMs: 35,
                  domInteractiveMs: 620,
                  domContentLoadedMs: 680,
                  loadEventMs: 1120,
                },
                network: {
                  totalRequests: 12,
                  cachedRequests: 3,
                  transferBytes: 98304,
                  decodedBodyBytes: 204800,
                },
                dom: { domNodes: 310, jsEventListeners: 28 },
                cpuRendering: {
                  tbtMs: 45,
                  fpMs: 540,
                  layoutCount: 6,
                  layoutDurationMs: 12.4,
                  recalcStyleCount: 11,
                  recalcStyleDurationMs: 7.2,
                  scriptDurationMs: 85.4,
                  v8CompileDurationMs: 14.1,
                  taskDurationMs: 140.8,
                },
                memory: { jsHeapUsedBytes: 10 * 1024 * 1024, jsHeapTotalBytes: 20 * 1024 * 1024 },
                coverage: {
                  unusedJsBytes: 25600,
                  totalJsBytes: 51200,
                  unusedCssBytes: 4096,
                  totalCssBytes: 8192,
                },
                cpuProfile: {
                  totalSampledMs: 120.5,
                  totalPageJsMs: 85.4,
                  sampleCount: 410,
                  topScripts: [
                    {
                      url: 'https://example.com/bundle.js',
                      selfTimeMs: 70.2,
                      selfPct: 82.2,
                    },
                  ],
                  hotFunctions: [
                    {
                      functionName: 'hydrateCatalog',
                      url: 'https://example.com/bundle.js',
                      lineNumber: 41,
                      parentFunctionName: 'bootApp',
                      selfTimeMs: 42.3,
                      selfPct: 49.5,
                      hitCount: 190,
                    },
                  ],
                },
              },
            },
          },
        ],
        coverageEvents: [],
      },
    });

    render(<MetricsTab />);
    await user.click(screen.getByTestId('metrics-source-deepscan'));

    const panel = screen.getByTestId('client-perf-panel');
    expect(panel).toBeInTheDocument();
    expect(screen.getByTestId('client-perf-source')).toHaveTextContent('CDP + Browser');
    expect(screen.getByTestId('perf-nav-card')).toHaveTextContent('540 ms');
    const navigationCard = screen.getByTestId('perf-nav-card');
    const navigationToggle = navigationCard.querySelector('summary')!;
    expect(navigationCard).not.toHaveAttribute('open');
    await user.click(navigationToggle);
    expect(navigationCard).toHaveAttribute('open');
    await user.click(navigationToggle);
    expect(navigationCard).not.toHaveAttribute('open');

    expect(screen.getByTestId('perf-network-card')).toHaveTextContent('12');
    expect(screen.getByTestId('perf-cpu-card')).toHaveTextContent('45 ms');
    expect(screen.getByTestId('perf-dom-card')).toHaveTextContent('310');
    expect(screen.getByTestId('perf-memory-card')).toHaveTextContent('10.0 MB');
    expect(screen.getByTestId('perf-coverage-card')).toHaveTextContent('50%');
    expect(screen.getByTestId('perf-cpu-profile-card')).toHaveTextContent('bundle.js');
    expect(screen.getByTestId('cpu-profile-summary')).toHaveTextContent('Main culprit: bundle.js');
    const cpuCard = screen.getByTestId('perf-cpu-profile-card');
    const cpuToggle = cpuCard.querySelector('summary')!;
    expect(cpuCard).not.toHaveAttribute('open');
    expect(cpuToggle).toHaveTextContent('Page JavaScript execution');
    await user.click(cpuToggle);
    expect(cpuCard).toHaveAttribute('open');
    expect(within(cpuCard).getByRole('button', { name: /Scripts/ })).toHaveAttribute('aria-pressed', 'true');
    expect(cpuCard).not.toHaveTextContent('via bootApp');
    await user.click(within(cpuCard).getByRole('button', { name: /Functions/ }));
    const functionButton = within(cpuCard).getByRole('button', { name: /hydrateCatalog/ });
    expect(functionButton).toHaveAttribute('aria-expanded', 'false');
    await user.click(functionButton);
    expect(functionButton).toHaveAttribute('aria-expanded', 'true');
    expect(cpuCard).toHaveTextContent('via bootApp');
    expect(cpuCard).toHaveTextContent('42.3 ms (49.5%)');
    await user.click(functionButton);
    expect(functionButton).toHaveAttribute('aria-expanded', 'false');
    await user.click(within(cpuCard).getByRole('button', { name: /Scripts/ }));
    expect(within(cpuCard).queryByRole('button', { name: /hydrateCatalog/ })).not.toBeInTheDocument();

    await user.click(cpuToggle);
    expect(cpuCard).not.toHaveAttribute('open');

  });

  it('lazily loads only the latest 3 Deep Scan runs initially and loads older history on demand', async () => {
    const user = userEvent.setup();
    const { clearScanDatabase, db } = await import('../../../storage/db');
    await clearScanDatabase();

    const runs = Array.from({ length: 5 }, (_, idx) => ({
      schemaVersion: 1,
      runId: `deep-lazy-${idx + 1}`,
      requestId: `req-lazy-${idx + 1}`,
      windowId: 1,
      mode: 'deep' as const,
      deepRunner: 'browser' as const,
      sanitizedTarget: `https://example.com/run-${idx + 1}`,
      origin: 'https://example.com',
      domainProfileId: 'generic' as const,
      domainProfileVersion: '1.0.0',
      status: 'completed' as const,
      sequence: 2,
      startedAt: 1000 + idx * 1000,
      updatedAt: 1500 + idx * 1000,
      deadlineAt: 60000,
      finishedAt: 1500 + idx * 1000,
      progress: {
        attemptedPages: 1,
        maxPages: 5,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Deep scan complete',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: `https://example.com/run-${idx + 1}`,
          depth: 0,
          responseStatus: null,
          inspectionScope: 'dom_snapshot' as const,
          durationMs: 50,
          startedAt: 1000 + idx * 1000,
          outcomes: [],
          coverageEvents: [],
          vitals: {
            pageId: 'page-1',
            pageUrl: `https://example.com/run-${idx + 1}`,
            pathname: `/run-${idx + 1}`,
            navigationType: 'navigate' as const,
            lcp: {
              name: 'LCP' as const,
              value: 900 + idx * 100,
              rating: 'good' as const,
              navigationType: 'navigate' as const,
              timestamp: 1000,
            },
            overallRating: 'good' as const,
            capturedAt: 1000 + idx * 1000,
          },
        },
      ],
      coverageEvents: [],
    }));
    await db.scanRuns.bulkPut(runs);

    render(<MetricsTab />);

    await screen.findByRole('button', { name: 'Compare' });
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    const loadOlderBtn = await screen.findByTestId('metrics-load-older-runs');
    expect(loadOlderBtn).toHaveTextContent('Load older runs (2 more)');
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    await user.click(screen.getByTestId('compare-baseline-select'));
    expect(screen.getAllByRole('option')).toHaveLength(3);
    await user.keyboard('{Escape}');

    await user.click(loadOlderBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('metrics-load-older-runs')).not.toBeInTheDocument();
    });
    await user.click(screen.getByTestId('compare-baseline-select'));
    expect(screen.getAllByRole('option')).toHaveLength(5);
  });
});
