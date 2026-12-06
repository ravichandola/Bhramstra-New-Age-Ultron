import { describe, expect, it } from 'vitest';
import {
  aggregateWorstRating,
  formatSampleCount,
  formatVitalValue,
  p75,
  rateMetric,
  summarizePageVitals,
  summarizeStepVitals,
} from '../metricsUtils';
import {
  DEFAULT_VITALS_CONFIG,
  isSpaNavigation,
  isVitalApplicableForNavigation,
} from '../webVitalsThresholds';
import type {
  CoreVitalName,
  NavigationType,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalSample,
} from '../webVitalsTypes';

function makeSample(
  name: CoreVitalName,
  value: number,
  navigationType: NavigationType = 'navigate'
): VitalSample {
  return {
    name,
    value,
    rating: rateMetric(name, value) ?? 'good',
    navigationType,
    timestamp: 1_700_000_000_000,
  };
}

describe('p75 (nearest-rank)', () => {
  it('returns null for an empty array or only non-finite values', () => {
    expect(p75([])).toBeNull();
    expect(p75([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])).toBeNull();
  });

  it('returns the single element for a 1-element array', () => {
    expect(p75([1420])).toBe(1420);
    expect(p75([0])).toBe(0);
  });

  it('computes nearest-rank p75 for even-length arrays without mutating input', () => {
    // length 4: ceil(0.75 * 4) = 3 -> index 2 -> 300
    const four = [400, 100, 300, 200];
    expect(p75(four)).toBe(300);
    expect(four).toEqual([400, 100, 300, 200]);

    // length 2: ceil(0.75 * 2) = 2 -> index 1 -> 250
    expect(p75([250, 100])).toBe(250);

    // length 8: ceil(0.75 * 8) = 6 -> index 5 -> 60
    expect(p75([80, 10, 50, 30, 70, 20, 60, 40])).toBe(60);
  });

  it('computes nearest-rank p75 for odd-length arrays', () => {
    // length 3: ceil(0.75 * 3) = 3 -> index 2 -> 300
    expect(p75([200, 100, 300])).toBe(300);

    // length 5: ceil(0.75 * 5) = 4 -> index 3 -> 400
    expect(p75([500, 100, 400, 200, 300])).toBe(400);

    // length 7: ceil(0.75 * 7) = 6 -> index 5 -> 600
    expect(p75([700, 100, 600, 200, 500, 300, 400])).toBe(600);
  });

  it('handles duplicate values correctly', () => {
    // length 4 -> index 2 -> 100
    expect(p75([100, 100, 500, 100])).toBe(100);
    // length 5 -> index 3 -> 20
    expect(p75([20, 10, 20, 30, 20])).toBe(20);
    // all identical
    expect(p75([0.05, 0.05, 0.05])).toBe(0.05);
  });

  it('ignores non-finite values mixed with valid numbers', () => {
    expect(p75([100, Number.NaN, 300, Number.POSITIVE_INFINITY, 200])).toBe(300);
  });
});

describe('rateMetric', () => {
  it('returns null for missing, negative, or non-finite values', () => {
    expect(rateMetric('LCP', null)).toBeNull();
    expect(rateMetric('LCP', undefined)).toBeNull();
    expect(rateMetric('LCP', Number.NaN)).toBeNull();
    expect(rateMetric('LCP', -1)).toBeNull();
  });

  it('rates LCP boundaries accurately', () => {
    expect(rateMetric('LCP', 0)).toBe('good');
    expect(rateMetric('LCP', 2500)).toBe('good');
    expect(rateMetric('LCP', 2501)).toBe('needs-improvement');
    expect(rateMetric('LCP', 4000)).toBe('needs-improvement');
    expect(rateMetric('LCP', 4001)).toBe('poor');
  });

  it('rates INP boundaries accurately', () => {
    expect(rateMetric('INP', 0)).toBe('good');
    expect(rateMetric('INP', 200)).toBe('good');
    expect(rateMetric('INP', 201)).toBe('needs-improvement');
    expect(rateMetric('INP', 500)).toBe('needs-improvement');
    expect(rateMetric('INP', 501)).toBe('poor');
  });

  it('rates CLS boundaries accurately', () => {
    expect(rateMetric('CLS', 0)).toBe('good');
    expect(rateMetric('CLS', 0.1)).toBe('good');
    expect(rateMetric('CLS', 0.101)).toBe('needs-improvement');
    expect(rateMetric('CLS', 0.25)).toBe('needs-improvement');
    expect(rateMetric('CLS', 0.251)).toBe('poor');
  });

  it('rates FCP boundaries accurately', () => {
    expect(rateMetric('FCP', 1800)).toBe('good');
    expect(rateMetric('FCP', 1801)).toBe('needs-improvement');
    expect(rateMetric('FCP', 3000)).toBe('needs-improvement');
    expect(rateMetric('FCP', 3001)).toBe('poor');
  });

  it('rates TTFB boundaries accurately', () => {
    expect(rateMetric('TTFB', 800)).toBe('good');
    expect(rateMetric('TTFB', 801)).toBe('needs-improvement');
    expect(rateMetric('TTFB', 1800)).toBe('needs-improvement');
    expect(rateMetric('TTFB', 1801)).toBe('poor');
  });
});

describe('SPA navigation exclusions and vitals summary aggregation', () => {
  it('identifies SPA navigation and excludes LCP, FCP, and TTFB for SPA steps', () => {
    expect(isSpaNavigation('spa-soft')).toBe(true);
    expect(isSpaNavigation('navigate')).toBe(false);

    expect(isVitalApplicableForNavigation('LCP', 'spa-soft')).toBe(false);
    expect(isVitalApplicableForNavigation('FCP', 'spa-soft')).toBe(false);
    expect(isVitalApplicableForNavigation('TTFB', 'spa-soft')).toBe(false);
    expect(isVitalApplicableForNavigation('INP', 'spa-soft')).toBe(true);
    expect(isVitalApplicableForNavigation('CLS', 'spa-soft')).toBe(true);
  });

  it('summarizes hard and SPA steps without counting SPA LCP/FCP/TTFB in p75', () => {
    const steps: StepVitalsRecord[] = [
      {
        stepId: 'step-1',
        stepOrder: 1,
        pageUrl: 'https://example.com/',
        pagePathname: '/',
        navigationType: 'navigate',
        settleWindowMs: DEFAULT_VITALS_CONFIG.settleWindowMs,
        lcp: makeSample('LCP', 1800, 'navigate'),
        inp: makeSample('INP', 120, 'navigate'),
        cls: makeSample('CLS', 0.04, 'navigate'),
        fcp: makeSample('FCP', 1100, 'navigate'),
        ttfb: makeSample('TTFB', 400, 'navigate'),
        overallRating: 'good',
        capturedAt: 1,
      },
      {
        stepId: 'step-2',
        stepOrder: 2,
        pageUrl: 'https://example.com/cart',
        pagePathname: '/cart',
        navigationType: 'spa-soft',
        settleWindowMs: DEFAULT_VITALS_CONFIG.settleWindowMs,
        // Even if present on payload, SPA hard-load metrics must be ignored in p75
        lcp: makeSample('LCP', 9999, 'spa-soft'),
        fcp: makeSample('FCP', 9999, 'spa-soft'),
        ttfb: makeSample('TTFB', 9999, 'spa-soft'),
        inp: makeSample('INP', 320, 'spa-soft'),
        cls: makeSample('CLS', 0.12, 'spa-soft'),
        overallRating: 'needs-improvement',
        capturedAt: 2,
      },
      {
        stepId: 'step-3',
        stepOrder: 3,
        pageUrl: 'https://example.com/checkout',
        pagePathname: '/checkout',
        navigationType: 'navigate',
        settleWindowMs: DEFAULT_VITALS_CONFIG.settleWindowMs,
        lcp: makeSample('LCP', 2900, 'navigate'),
        inp: makeSample('INP', 180, 'navigate'),
        cls: makeSample('CLS', 0.02, 'navigate'),
        fcp: makeSample('FCP', 1500, 'navigate'),
        ttfb: makeSample('TTFB', 650, 'navigate'),
        overallRating: 'needs-improvement',
        capturedAt: 3,
      },
    ];

    const summary = summarizeStepVitals(steps);

    // Hard-load vitals: 2 samples ([1800, 2900]) -> p75 index 1 -> 2900
    expect(summary.LCP.sampleCount).toBe(2);
    expect(summary.LCP.p75).toBe(2900);
    expect(summary.LCP.rating).toBe('needs-improvement');

    expect(summary.FCP.sampleCount).toBe(2);
    expect(summary.FCP.p75).toBe(1500);
    expect(summary.FCP.rating).toBe('good');

    expect(summary.TTFB.sampleCount).toBe(2);
    expect(summary.TTFB.p75).toBe(650);
    expect(summary.TTFB.rating).toBe('good');

    // Interactive/layout vitals: 3 samples ([120, 180, 320]) -> index ceil(2.25)-1 = 2 -> 320
    expect(summary.INP.sampleCount).toBe(3);
    expect(summary.INP.p75).toBe(320);
    expect(summary.INP.rating).toBe('needs-improvement');

    expect(summary.CLS.sampleCount).toBe(3);
    expect(summary.CLS.p75).toBe(0.12);
    expect(summary.CLS.rating).toBe('needs-improvement');

    expect(summary.overallRating).toBe('needs-improvement');
  });

  it('returns null p75 and 0 samples when only SPA steps exist for LCP/FCP/TTFB', () => {
    const spaOnly: StepVitalsRecord[] = [
      {
        stepId: 's1',
        stepOrder: 1,
        pageUrl: 'https://example.com/a',
        pagePathname: '/a',
        navigationType: 'spa-soft',
        settleWindowMs: 500,
        inp: makeSample('INP', 90, 'spa-soft'),
        cls: makeSample('CLS', 0.01, 'spa-soft'),
        overallRating: 'good',
        capturedAt: 1,
      },
    ];

    const summary = summarizeStepVitals(spaOnly);
    expect(summary.LCP).toMatchObject({ p75: null, rating: null, sampleCount: 0 });
    expect(summary.FCP).toMatchObject({ p75: null, rating: null, sampleCount: 0 });
    expect(summary.TTFB).toMatchObject({ p75: null, rating: null, sampleCount: 0 });
    expect(summary.INP).toMatchObject({ p75: 90, rating: 'good', sampleCount: 1 });
    expect(summary.overallRating).toBe('good');
  });

  it('summarizes Deep Scan page vitals with p75 and worst overall rating', () => {
    const pages: PageVitalsRecord[] = [
      {
        pageId: 'p1',
        pageUrl: 'https://example.com/',
        pathname: '/',
        navigationType: 'navigate',
        lcp: makeSample('LCP', 1200),
        cls: makeSample('CLS', 0.05),
        overallRating: 'good',
        capturedAt: 1,
      },
      {
        pageId: 'p2',
        pageUrl: 'https://example.com/pricing',
        pathname: '/pricing',
        navigationType: 'navigate',
        lcp: makeSample('LCP', 4200),
        cls: makeSample('CLS', 0.08),
        overallRating: 'poor',
        capturedAt: 2,
      },
    ];

    const summary = summarizePageVitals(pages);
    expect(summary.LCP.sampleCount).toBe(2);
    expect(summary.LCP.p75).toBe(4200);
    expect(summary.LCP.rating).toBe('poor');
    expect(summary.overallRating).toBe('poor');
  });
});

describe('formatting, worst rating, and default config', () => {
  it('picks the worst rating across non-null ratings', () => {
    expect(aggregateWorstRating([])).toBeNull();
    expect(aggregateWorstRating([null, undefined])).toBeNull();
    expect(aggregateWorstRating(['good', null, 'good'])).toBe('good');
    expect(aggregateWorstRating(['good', 'needs-improvement'])).toBe('needs-improvement');
    expect(aggregateWorstRating(['good', 'poor', 'needs-improvement'])).toBe('poor');
  });

  it('formats vital values and sample counts cleanly', () => {
    expect(formatVitalValue('LCP', null)).toBe('N/A');
    expect(formatVitalValue('LCP', 2499.6)).toBe('2500 ms');
    expect(formatVitalValue('CLS', 0.1234)).toBe('0.123');
    expect(formatVitalValue('CLS', 0)).toBe('0');

    expect(formatSampleCount(0)).toBe('0 samples');
    expect(formatSampleCount(1)).toBe('1 sample');
    expect(formatSampleCount(5)).toBe('5 samples');
  });

  it('exposes finalized default config values', () => {
    expect(DEFAULT_VITALS_CONFIG).toEqual({
      settleWindowMs: 500,
      compareTolerancePct: 5,
      regressionThresholdPct: 10,
    });
  });
});
