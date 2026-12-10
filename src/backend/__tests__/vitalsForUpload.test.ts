import { describe, expect, it } from 'vitest';
import type { StepVitalsRecord, VitalSample } from '../../features/metrics/webVitalsTypes';
import { MAX_SHARED_VITALS, vitalsForUpload } from '../vitalsForUpload';

const sample = (name: string, value: number, rating = 'good') => ({ name, value, rating, navigationType: 'navigate', timestamp: 1 }) as VitalSample;
const record = (over: Partial<StepVitalsRecord>): StepVitalsRecord =>
  ({ stepId: 's', stepOrder: 1, pageUrl: 'https://shop.test/', pagePathname: '/', navigationType: 'navigate', settleWindowMs: 0, overallRating: 'good', capturedAt: 1, ...over }) as StepVitalsRecord;

describe('vitalsForUpload', () => {
  it('keeps the page path and the numbers, never the query or a personal value in the path', () => {
    const out = vitalsForUpload([
      record({ pagePathname: '', pageUrl: 'https://shop.test/u/neha@acme.in?token=abc#x', lcp: sample('LCP', 2100), inp: sample('INP', 300, 'needs-improvement') }),
      record({ pagePathname: '/cart', cls: sample('CLS', 0.01), ttfb: null, fcp: sample('FCP', Number.NaN) }),
    ]);
    expect(out).toEqual([
      { page: '/u/[email]', metric: 'LCP', value: 2100, rating: 'good' },
      { page: '/u/[email]', metric: 'INP', value: 300, rating: 'needs-improvement' },
      { page: '/cart', metric: 'CLS', value: 0.01, rating: 'good' },
    ]);
  });

  it('sends nothing when nothing was measured, and at most the database limit', () => {
    expect(vitalsForUpload(undefined)).toEqual([]);
    const many = Array.from({ length: 100 }, () => record({ lcp: sample('LCP', 1), cls: sample('CLS', 0), fcp: sample('FCP', 1) }));
    expect(vitalsForUpload(many)).toHaveLength(MAX_SHARED_VITALS);
  });
});
