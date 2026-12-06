import { describe, expect, it } from 'vitest';
import {
  buildPageVitalsFromSnapshot,
  correlateStepsAndVitals,
} from '../../../collector/stepVitalsWindow';
import {
  buildVitalsCollectorScript,
  VITALS_COLLECTOR_CHANNEL,
} from '../../../collector/vitalsCollector';
import { db } from '../../../storage/db';
import type { ActionItem, RecordingSession } from '../../../types/session';
import {
  compareDeepScanRuns,
  compareRecordingRuns,
  computeMetricDelta,
} from '../metricsCompare';
import {
  buildComparisonCsv,
  buildComparisonJson,
  buildDeepScanVitalsJson,
  buildRecordingVitalsJson,
  buildVitalsCsv,
} from '../metricsExport';
import { rateMetric } from '../metricsUtils';
import type {
  CoreVitalName,
  NavigationType,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalSample,
  VitalsEvent,
} from '../webVitalsTypes';

function sample(
  name: CoreVitalName,
  value: number,
  navigationType: NavigationType = 'navigate'
): VitalSample {
  return {
    name,
    value,
    rating: rateMetric(name, value) ?? 'good',
    navigationType,
    timestamp: 1000,
    attribution: { target: '#hero' },
  };
}

function makeStep(
  stepOrder: number,
  overrides: Partial<StepVitalsRecord> = {}
): StepVitalsRecord {
  const nav = overrides.navigationType ?? 'navigate';
  return {
    stepId: `step-${stepOrder}`,
    stepOrder,
    stepLabel: `Step ${stepOrder}`,
    pageUrl: `https://example.com/p${stepOrder}`,
    pagePathname: `/p${stepOrder}`,
    navigationType: nav,
    settleWindowMs: 500,
    lcp: nav === 'spa-soft' ? null : sample('LCP', 1800, nav),
    inp: sample('INP', 120, nav),
    cls: sample('CLS', 0.04, nav),
    fcp: nav === 'spa-soft' ? null : sample('FCP', 900, nav),
    ttfb: nav === 'spa-soft' ? null : sample('TTFB', 300, nav),
    longTasks: { count: 1, totalDurationMs: 65, maxDurationMs: 65 },
    overallRating: 'good',
    capturedAt: 1000 + stepOrder * 1000,
    ...overrides,
  };
}

describe('Phase 2 & 3: collector script and step settle windowing', () => {
  it('generates a syntactically valid self-contained collector IIFE string', () => {
    const script = buildVitalsCollectorScript();
    expect(script).toContain(VITALS_COLLECTOR_CHANNEL);
    expect(() => new Function(script)).not.toThrow();
  });

  it('correlates hard-load vitals to initial step and keeps SPA steps isolated within 500ms settle window', () => {
    const actions: ActionItem[] = [
      {
        id: 'a1',
        sessionId: 's1',
        step: 1,
        kind: 'navigation',
        label: 'Open /orders',
        timestamp: 1000,
        selector: 'window.location.pathname',
        durationMs: 0,
        result: 'Route changed -> /orders',
      },
      {
        id: 'a2',
        sessionId: 's1',
        step: 2,
        kind: 'click',
        label: 'Click Filter',
        timestamp: 3000,
        selector: '#filter-btn',
        durationMs: 40,
        result: 'Clicked',
      },
    ];

    const events: VitalsEvent[] = [
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders',
        navigationType: 'navigate',
        metric: sample('TTFB', 350, 'navigate'),
        timestamp: 400,
      },
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders',
        navigationType: 'navigate',
        metric: sample('FCP', 980, 'navigate'),
        timestamp: 700,
      },
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders',
        navigationType: 'navigate',
        metric: sample('LCP', 1750, 'navigate'),
        timestamp: 1200,
      },
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders?status=open',
        navigationType: 'spa-soft',
        metric: sample('INP', 240, 'spa-soft'),
        timestamp: 3180,
      },
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders?status=open',
        navigationType: 'spa-soft',
        longTask: { startTime: 3200, durationMs: 85 },
        timestamp: 3250,
      },
      // Outside 500ms settle window after step 2 (3250 + 500 = 3750)
      {
        documentId: 'doc-1',
        url: 'https://example.com/orders?status=open',
        navigationType: 'spa-soft',
        longTask: { startTime: 4500, durationMs: 120 },
        timestamp: 4500,
      },
    ];

    const correlated = correlateStepsAndVitals(actions, events, { settleWindowMs: 500 });
    expect(correlated).toHaveLength(2);

    expect(correlated[0]?.navigationType).toBe('navigate');
    expect(correlated[0]?.lcp?.value).toBe(1750);
    expect(correlated[0]?.fcp?.value).toBe(980);
    expect(correlated[0]?.ttfb?.value).toBe(350);

    expect(correlated[1]?.navigationType).toBe('spa-soft');
    expect(correlated[1]?.lcp).toBeNull();
    expect(correlated[1]?.fcp).toBeNull();
    expect(correlated[1]?.ttfb).toBeNull();
    expect(correlated[1]?.inp?.value).toBe(240);
    expect(correlated[1]?.longTasks).toEqual({
      count: 1,
      totalDurationMs: 85,
      maxDurationMs: 85,
    });
  });

  it('builds sanitized PageVitalsRecord from Playwright snapshot', () => {
    const pageVitals = buildPageVitalsFromSnapshot('page-1', 'https://example.com/home', {
      documentId: 'doc-p1',
      url: 'https://example.com/home?token=secret',
      navigationType: 'navigate',
      metrics: {
        LCP: sample('LCP', 2100),
        INP: sample('INP', 140),
        CLS: sample('CLS', 0.05),
      },
      longTasks: [{ startTime: 100, durationMs: 70 }],
      events: [],
      capturedAt: 5000,
    });

    expect(pageVitals).toBeDefined();
    expect(pageVitals?.pageUrl).toBe('https://example.com/home');
    expect(pageVitals?.lcp?.value).toBe(2100);
    expect(pageVitals?.overallRating).toBe('good');
    expect(pageVitals?.longTasks?.count).toBe(1);
  });
});

describe('Phase 4: backward-compatible Dexie persistence', () => {
  it('reads older RecordingSession records without vitals fields safely', async () => {
    const legacySession: RecordingSession = {
      id: 'legacy-1',
      targetId: 'qa',
      targetLabel: 'QA',
      origin: 'qa.example.com',
      entryRoute: '/orders',
      status: 'stopped',
      collector: 'Stopped',
      startedAt: 1000,
      stoppedAt: 2000,
      segments: [{ id: 'seg-1', startedAt: 1000, endedAt: 2000 }],
      gaps: [],
    };
    await db.sessions.put(legacySession);
    const loaded = await db.sessions.get('legacy-1');
    expect(loaded).toBeDefined();
    expect(loaded?.stepVitals).toBeUndefined();
  });
});

describe('Phase 8: run-to-run comparison & regression rules', () => {
  it('respects ±5% tolerance band, bucket-drop regression, and >10% regression', () => {
    // Within ±5% and same bucket -> same
    const sameDelta = computeMetricDelta('LCP', 2000, 2080, 'good', 'good');
    expect(sameDelta.trend).toBe('same');

    // Rating bucket drop (good -> needs-improvement) even < 10% -> regressed
    const bucketDrop = computeMetricDelta('LCP', 2450, 2550, 'good', 'needs-improvement');
    expect(bucketDrop.regressedByBucketDrop).toBe(true);
    expect(bucketDrop.trend).toBe('regressed');

    // >10% worse even inside same bucket -> regressed
    const pctDrop = computeMetricDelta('LCP', 1000, 1150, 'good', 'good');
    expect(pctDrop.regressedByThreshold).toBe(true);
    expect(pctDrop.trend).toBe('regressed');

    // >5% faster -> improved
    const improved = computeMetricDelta('INP', 240, 170, 'needs-improvement', 'good');
    expect(improved.trend).toBe('improved');
  });

  it('matches steps across runs and marks edited steps as new/removed without crashing', () => {
    const baseline: StepVitalsRecord[] = [
      makeStep(1, { stepId: 'b-1', lcp: sample('LCP', 1500) }),
      makeStep(2, { stepId: 'b-2', lcp: sample('LCP', 2000) }),
      makeStep(3, { stepId: 'b-3', lcp: sample('LCP', 1800) }),
    ];
    const current: StepVitalsRecord[] = [
      makeStep(1, { stepId: 'c-1', lcp: sample('LCP', 1520) }), // +1.3% -> same
      makeStep(2, { stepId: 'c-2', lcp: sample('LCP', 2800), overallRating: 'needs-improvement' }), // regressed
      makeStep(4, { stepId: 'c-4', stepLabel: 'New step', lcp: sample('LCP', 1400) }), // new
    ];

    const result = compareRecordingRuns(baseline, current);
    expect(result.regressedCount).toBe(1);
    expect(result.newCount).toBe(1);
    expect(result.removedCount).toBe(1);
    expect(result.entries.find((e) => e.key === 'c-4')?.status).toBe('new');
    expect(result.entries.find((e) => e.key === 'b-3')?.status).toBe('removed');
  });

  it('compares Deep Scan runs page-wise by normalized URL', () => {
    const basePages: PageVitalsRecord[] = [
      {
        pageId: 'p1',
        pageUrl: 'https://example.com/',
        pathname: '/',
        navigationType: 'navigate',
        lcp: sample('LCP', 1400),
        inp: sample('INP', 100),
        cls: sample('CLS', 0.02),
        overallRating: 'good',
        capturedAt: 1,
      },
      {
        pageId: 'p2',
        pageUrl: 'https://example.com/old',
        pathname: '/old',
        navigationType: 'navigate',
        lcp: sample('LCP', 1500),
        overallRating: 'good',
        capturedAt: 2,
      },
    ];
    const curPages: PageVitalsRecord[] = [
      {
        pageId: 'c1',
        pageUrl: 'https://example.com',
        pathname: '/',
        navigationType: 'navigate',
        lcp: sample('LCP', 2700),
        inp: sample('INP', 100),
        cls: sample('CLS', 0.02),
        overallRating: 'needs-improvement',
        capturedAt: 3,
      },
      {
        pageId: 'c2',
        pageUrl: 'https://example.com/new',
        pathname: '/new',
        navigationType: 'navigate',
        lcp: sample('LCP', 1300),
        overallRating: 'good',
        capturedAt: 4,
      },
    ];

    const res = compareDeepScanRuns(basePages, curPages);
    expect(res.entries.find((e) => e.label === '/')?.status).toBe('matched');
    expect(res.entries.find((e) => e.label === '/')?.overallTrend).toBe('regressed');
    expect(res.newCount).toBe(1);
    expect(res.removedCount).toBe(1);
  });
});

describe('Phase 7: JSON and CSV export (recording, deep scan, comparison)', () => {
  it('exports required CSV columns with N/A for SPA hard-load metrics and full JSON payload', () => {
    const steps: StepVitalsRecord[] = [
      makeStep(1, { stepLabel: 'Load "Home", page' }),
      makeStep(2, { navigationType: 'spa-soft', stepLabel: 'Click tab' }),
    ];

    const csv = buildVitalsCsv(steps);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('step,page,navType,LCP,INP,CLS,FCP,TTFB,rating,longTasks');
    expect(lines[1]).toContain('"1: Load ""Home"", page"');
    expect(lines[2]).toContain('spa-soft,N/A,120 ms,0.04,N/A,N/A,good,1');

    const json = JSON.parse(
      buildRecordingVitalsJson({
        runId: 'run-1',
        label: 'QA',
        steps,
        rawEvents: [],
      })
    );
    expect(json.mode).toBe('recording');
    expect(json.summary.LCP.sampleCount).toBe(1);
    expect(json.steps).toHaveLength(2);

    const deepJson = JSON.parse(
      buildDeepScanVitalsJson({
        runId: 'scan-1',
        label: 'https://example.com',
        pages: [],
      })
    );
    expect(deepJson.mode).toBe('deep-scan');
  });

  it('exports comparison CSV and JSON with baseline, current, and delta columns', () => {
    const cmp = compareRecordingRuns([makeStep(1)], [makeStep(1, { lcp: sample('LCP', 2800) })]);
    const csv = buildComparisonCsv(cmp);
    const header = csv.split('\n')[0] ?? '';
    expect(header).toContain('LCP_baseline');
    expect(header).toContain('LCP_current');
    expect(header).toContain('LCP_deltaAbs');
    expect(header).toContain('LCP_deltaPct');
    expect(header).toContain('LCP_trend');
    expect(csv).toContain('summary_p75');

    const json = JSON.parse(
      buildComparisonJson(cmp, { baselineRunId: 'r1', currentRunId: 'r2' })
    );
    expect(json.baselineRunId).toBe('r1');
    expect(json.currentRunId).toBe('r2');
    expect(json.summaryDeltas.LCP.trend).toBe('regressed');
  });

  it('summarizes V8 CPU profiles from both CDP Profiler.stop and Chrome Tracing chunks', async () => {
    const { buildCdpCollectedTelemetry } = await import('../../../collector/cdpParser');

    const fromProfiler = buildCdpCollectedTelemetry({
      cpuProfile: {
        nodes: [
          { id: 1, callFrame: { functionName: '(idle)', url: '' } },
          {
            id: 2,
            callFrame: {
              functionName: 'heavySort',
              url: 'https://shop.example.com/app.js?token=secret123',
              lineNumber: 12,
            },
          },
          {
            id: 3,
            callFrame: {
              functionName: 'internalExt',
              url: 'chrome-extension://abc/content.js',
              lineNumber: 1,
            },
          },
        ],
        samples: [1, 2, 2, 3],
        timeDeltas: [50000, 3000, 2000, 1000],
      },
    });
    expect(fromProfiler.cpuProfile?.totalPageJsMs).toBe(5);
    expect(fromProfiler.cpuProfile?.hotFunctions[0]).toMatchObject({
      functionName: 'heavySort',
      lineNumber: 12,
      selfTimeMs: 5,
      selfPct: 100,
      hitCount: 2,
    });

    const fromTrace = buildCdpCollectedTelemetry({
      traceEvents: [
        {
          name: 'ProfileChunk',
          id: '0x1',
          args: {
            data: {
              cpuProfile: {
                nodes: [
                  { id: 1, callFrame: { functionName: '(idle)', url: '' } },
                  {
                    id: 10,
                    parent: 1,
                    callFrame: {
                      functionName: 'mountDealsPage',
                      url: 'http://127.0.0.1:4174/main.js',
                      lineNumber: 1,
                    },
                  },
                  {
                    id: 2,
                    parent: 10,
                    callFrame: {
                      functionName: 'renderList',
                      url: 'http://127.0.0.1:4174/main.js',
                      lineNumber: 4,
                    },
                  },
                ],
                samples: [1, 2],
              },
              timeDeltas: [10000, 2500],
            },
          },
        },
      ],
    });
    expect(fromTrace.cpuProfile?.totalPageJsMs).toBe(2.5);
    expect(fromTrace.cpuProfile?.topScripts?.[0]).toMatchObject({
      url: 'http://127.0.0.1:4174/main.js',
      selfTimeMs: 2.5,
      selfPct: 100,
    });
    expect(fromTrace.cpuProfile?.hotFunctions[0]).toMatchObject({
      functionName: 'renderList',
      parentFunctionName: 'mountDealsPage',
    });
  });
});
