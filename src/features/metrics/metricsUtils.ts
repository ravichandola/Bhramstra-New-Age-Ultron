import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import {
  CORE_VITAL_NAMES,
  RATING_SEVERITY_ORDER,
  WEB_VITALS_THRESHOLDS,
  isVitalApplicableForNavigation,
} from './webVitalsThresholds';
import type {
  CoreVitalName,
  MetricRating,
  PageVitalsRecord,
  PercentileMetricSummary,
  StepVitalsRecord,
  VitalSample,
  VitalsSummary,
} from './webVitalsTypes';

export interface ComputedMetrics {
  coveragePct: number;
  passRateLabel: string;
  passRateSublabel: string;
  actionsPerMin: string;
  clicks: number;
  inputs: number;
  navigations: number;
  checkpointsCount: number;
  buckets: number[];
}

export function computeSessionMetrics(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[],
  activeDurationMs: number
): ComputedMetrics {
  const gapPenalty = Math.min(40, session.gaps.length * 6);
  const coveragePct = Math.max(60, 100 - gapPenalty);

  const passedCount = checkpoints.filter((c) => c.status === 'pass').length;
  const passRateLabel =
    checkpoints.length === 0
      ? '—'
      : `${Math.round((passedCount / checkpoints.length) * 100)}%`;
  const passRateSublabel =
    checkpoints.length === 0
      ? 'No checks yet'
      : `${passedCount} of ${checkpoints.length} checks`;

  const durationMinutes = Math.max(activeDurationMs / 60_000, 1 / 6);
  const rate = actions.length / durationMinutes;
  const actionsPerMin = rate.toFixed(1);

  const clicks = actions.filter((a) => a.kind === 'click').length;
  const inputs = actions.filter((a) => a.kind === 'input').length;
  const navigations = actions.filter((a) => a.kind === 'navigation').length;
  const checkpointsCount = checkpoints.length;

  const bucketCount = 8;
  const buckets = Array.from({ length: bucketCount }, () => 0);
  if (actions.length > 0) {
    const start = session.startedAt;
    const span = Math.max(1000, activeDurationMs);
    for (const action of actions) {
      const ratio = Math.min(0.999, Math.max(0, (action.timestamp - start) / span));
      const idx = Math.floor(ratio * bucketCount);
      buckets[idx] = (buckets[idx] ?? 0) + 1;
    }
  }

  return {
    coveragePct,
    passRateLabel,
    passRateSublabel,
    actionsPerMin,
    clicks,
    inputs,
    navigations,
    checkpointsCount,
    buckets,
  };
}

/**
 * Computes the 75th percentile using the nearest-rank method.
 * Returns null when no finite numeric samples are available (displayed as N/A).
 */
export function p75(values: readonly number[]): number | null {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;

  const sorted = [...valid].sort((a, b) => a - b);
  const rankIndex = Math.ceil(0.75 * sorted.length) - 1;
  return sorted[rankIndex] ?? null;
}

/**
 * Rates a Core Web Vital numeric value against Google's standard thresholds.
 * Returns null for missing, negative, or non-finite values.
 */
export function rateMetric(
  metric: CoreVitalName,
  value: number | null | undefined
): MetricRating | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return null;
  }
  const threshold = WEB_VITALS_THRESHOLDS[metric];
  if (value <= threshold.good) return 'good';
  if (value <= threshold.poor) return 'needs-improvement';
  return 'poor';
}

export function aggregateWorstRating(
  ratings: readonly (MetricRating | null | undefined)[]
): MetricRating | null {
  let worst: MetricRating | null = null;
  for (const rating of ratings) {
    if (!rating) continue;
    if (!worst || RATING_SEVERITY_ORDER[rating] > RATING_SEVERITY_ORDER[worst]) {
      worst = rating;
    }
  }
  return worst;
}

type VitalsRecordLike = Pick<
  StepVitalsRecord | PageVitalsRecord,
  'navigationType' | 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb'
>;

function getSampleForVital(
  record: VitalsRecordLike,
  metric: CoreVitalName
): VitalSample | null | undefined {
  switch (metric) {
    case 'LCP':
      return record.lcp;
    case 'INP':
      return record.inp;
    case 'CLS':
      return record.cls;
    case 'FCP':
      return record.fcp;
    case 'TTFB':
      return record.ttfb;
  }
}

export function summarizeVitals(records: readonly VitalsRecordLike[]): VitalsSummary {
  const entries = {} as Record<CoreVitalName, PercentileMetricSummary>;

  for (const metric of CORE_VITAL_NAMES) {
    const values: number[] = [];
    for (const record of records) {
      if (!isVitalApplicableForNavigation(metric, record.navigationType)) {
        continue;
      }
      const sample = getSampleForVital(record, metric);
      if (sample && Number.isFinite(sample.value) && sample.value >= 0) {
        values.push(sample.value);
      }
    }

    const valueP75 = p75(values);
    entries[metric] = {
      metric,
      p75: valueP75,
      rating: rateMetric(metric, valueP75),
      sampleCount: values.length,
      unit: WEB_VITALS_THRESHOLDS[metric].unit,
    };
  }

  return {
    ...entries,
    overallRating: aggregateWorstRating(
      CORE_VITAL_NAMES.map((metric) => entries[metric].rating)
    ),
  };
}

export function summarizeStepVitals(steps: readonly StepVitalsRecord[]): VitalsSummary {
  return summarizeVitals(steps);
}

export function summarizePageVitals(pages: readonly PageVitalsRecord[]): VitalsSummary {
  return summarizeVitals(pages);
}

export function formatVitalValue(
  metric: CoreVitalName,
  value: number | null | undefined
): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return 'N/A';
  }
  if (WEB_VITALS_THRESHOLDS[metric].unit === 'score') {
    return Number(value.toFixed(3)).toString();
  }
  return `${Math.round(value)} ms`;
}

export function formatSampleCount(sampleCount: number): string {
  return sampleCount === 1 ? '1 sample' : `${sampleCount} samples`;
}
