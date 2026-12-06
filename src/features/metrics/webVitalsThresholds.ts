import type {
  CoreVitalName,
  MetricRating,
  MetricThreshold,
  NavigationType,
  VitalsCollectorConfig,
} from './webVitalsTypes';

export const CORE_VITAL_NAMES: readonly CoreVitalName[] = [
  'LCP',
  'INP',
  'CLS',
  'FCP',
  'TTFB',
];

export const WEB_VITALS_THRESHOLDS: Readonly<Record<CoreVitalName, MetricThreshold>> = {
  LCP: {
    good: 2500,
    poor: 4000,
    unit: 'ms',
    label: 'Largest Contentful Paint',
  },
  INP: {
    good: 200,
    poor: 500,
    unit: 'ms',
    label: 'Interaction to Next Paint',
  },
  CLS: {
    good: 0.1,
    poor: 0.25,
    unit: 'score',
    label: 'Cumulative Layout Shift',
  },
  FCP: {
    good: 1800,
    poor: 3000,
    unit: 'ms',
    label: 'First Contentful Paint',
  },
  TTFB: {
    good: 800,
    poor: 1800,
    unit: 'ms',
    label: 'Time to First Byte',
  },
};

/**
 * Hard-load vitals are not defined for SPA soft navigations and must be
 * excluded from p75 summary aggregation on SPA steps.
 */
export const SPA_EXCLUDED_VITALS: ReadonlySet<CoreVitalName> = new Set([
  'LCP',
  'FCP',
  'TTFB',
]);

export const DEFAULT_VITALS_CONFIG: Readonly<VitalsCollectorConfig> = {
  settleWindowMs: 500,
  compareTolerancePct: 5,
  regressionThresholdPct: 10,
};

export const RATING_SEVERITY_ORDER: Readonly<Record<MetricRating, number>> = {
  good: 0,
  'needs-improvement': 1,
  poor: 2,
};

export function isSpaNavigation(navigationType: NavigationType): boolean {
  return navigationType === 'spa-soft';
}

export function isVitalApplicableForNavigation(
  metric: CoreVitalName,
  navigationType: NavigationType
): boolean {
  if (isSpaNavigation(navigationType) && SPA_EXCLUDED_VITALS.has(metric)) {
    return false;
  }
  return true;
}
