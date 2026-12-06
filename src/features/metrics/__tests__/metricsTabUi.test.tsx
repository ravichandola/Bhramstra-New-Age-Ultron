import { render, screen, within } from '@testing-library/react';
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
    useScanStore.setState({ activeRun: null, report: null });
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

    // Per-step table + filters
    expect(screen.getByTestId('vitals-row-c1')).toBeInTheDocument();
    expect(screen.getByTestId('vitals-row-c2')).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('vitals-nav-filter'), 'spa');
    expect(screen.queryByTestId('vitals-row-c1')).not.toBeInTheDocument();
    expect(screen.getByTestId('vitals-row-c2')).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('vitals-nav-filter'), 'all');
    await user.click(screen.getByTestId('vitals-row-c1'));

    // Detail drawer shows attribution and long tasks
    const drawer = screen.getByTestId('vitals-detail-drawer');
    expect(drawer).toHaveTextContent('img.hero-banner');
    expect(drawer).toHaveTextContent('74 ms');

    // Run-to-run comparison shows delta table, regression, new/removed, and noise note (Criteria 11 & 12)
    const compare = screen.getByTestId('vitals-compare-section');
    expect(compare).toHaveTextContent('noise possible');
    expect(within(compare).getByTestId('compare-status-new')).toHaveTextContent('new');
    expect(within(compare).getByTestId('compare-status-removed')).toHaveTextContent('removed');
    expect(within(compare).getAllByTestId('compare-trend-regressed').length).toBeGreaterThan(0);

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
          overallRating: 'needs-improvement',
          capturedAt: 1000,
        },
      },
    ];

    render(<ScanPageResults pages={pages} />);
    expect(screen.getByTestId('scan-page-vitals-rating')).toHaveTextContent('Needs improvement');
    expect(screen.getByTestId('scan-page-vitals-strip')).toHaveTextContent('LCP 2900 ms');
  });
});
