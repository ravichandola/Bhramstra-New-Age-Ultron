import { summarizePageVitals, summarizeStepVitals } from './metricsUtils';
import {
  CORE_VITAL_NAMES,
  DEFAULT_VITALS_CONFIG,
  RATING_SEVERITY_ORDER,
  isVitalApplicableForNavigation,
} from './webVitalsThresholds';
import type {
  ComparisonTrend,
  CoreVitalName,
  MetricDelta,
  MetricRating,
  NavigationType,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalSample,
  VitalsCollectorConfig,
  VitalsSummary,
} from './webVitalsTypes';

export type MatchedItemStatus = 'matched' | 'new' | 'removed';

export interface ComparedEntry {
  key: string;
  label: string;
  pageUrl: string;
  status: MatchedItemStatus;
  baselineNavType: NavigationType | null;
  currentNavType: NavigationType | null;
  deltas: Record<CoreVitalName, MetricDelta>;
  overallTrend: ComparisonTrend;
}

export interface VitalsComparisonResult {
  kind: 'recording' | 'deep-scan';
  baselineSummary: VitalsSummary;
  currentSummary: VitalsSummary;
  summaryDeltas: Record<CoreVitalName, MetricDelta>;
  entries: ComparedEntry[];
  regressedCount: number;
  improvedCount: number;
  newCount: number;
  removedCount: number;
  config: VitalsCollectorConfig;
}

function getSample(
  record: Pick<StepVitalsRecord | PageVitalsRecord, 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb'>,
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

export function computeMetricDelta(
  metric: CoreVitalName,
  baseline: number | null,
  current: number | null,
  baselineRating: MetricRating | null,
  currentRating: MetricRating | null,
  config: VitalsCollectorConfig = DEFAULT_VITALS_CONFIG
): MetricDelta {
  if (
    baseline === null ||
    current === null ||
    !Number.isFinite(baseline) ||
    !Number.isFinite(current)
  ) {
    return {
      metric,
      baseline,
      current,
      deltaAbs: null,
      deltaPct: null,
      baselineRating,
      currentRating,
      trend: 'same',
      regressedByBucketDrop: false,
      regressedByThreshold: false,
    };
  }

  const rawAbs = current - baseline;
  const deltaAbs =
    metric === 'CLS' ? Math.round(rawAbs * 10000) / 10000 : Math.round(rawAbs * 100) / 100;
  const deltaPct =
    baseline === 0
      ? current === 0
        ? 0
        : 100
      : Math.round(((current - baseline) / baseline) * 1000) / 10;

  const regressedByBucketDrop = Boolean(
    baselineRating &&
      currentRating &&
      RATING_SEVERITY_ORDER[currentRating] > RATING_SEVERITY_ORDER[baselineRating]
  );
  const improvedByBucket = Boolean(
    baselineRating &&
      currentRating &&
      RATING_SEVERITY_ORDER[currentRating] < RATING_SEVERITY_ORDER[baselineRating]
  );

  const regressedByThreshold = deltaPct > config.regressionThresholdPct;
  let trend: ComparisonTrend = 'same';

  if (regressedByBucketDrop || regressedByThreshold) {
    trend = 'regressed';
  } else if (
    improvedByBucket ||
    (deltaPct < -config.compareTolerancePct && !regressedByBucketDrop)
  ) {
    trend = 'improved';
  }

  return {
    metric,
    baseline,
    current,
    deltaAbs,
    deltaPct,
    baselineRating,
    currentRating,
    trend,
    regressedByBucketDrop,
    regressedByThreshold,
  };
}

function buildDeltasForPair(
  baseline: StepVitalsRecord | PageVitalsRecord | undefined,
  current: StepVitalsRecord | PageVitalsRecord | undefined,
  config: VitalsCollectorConfig
): { deltas: Record<CoreVitalName, MetricDelta>; overallTrend: ComparisonTrend } {
  const deltas = {} as Record<CoreVitalName, MetricDelta>;
  let hasRegressed = false;
  let hasImproved = false;

  for (const metric of CORE_VITAL_NAMES) {
    const bSample =
      baseline && isVitalApplicableForNavigation(metric, baseline.navigationType)
        ? getSample(baseline, metric)
        : null;
    const cSample =
      current && isVitalApplicableForNavigation(metric, current.navigationType)
        ? getSample(current, metric)
        : null;

    const delta = computeMetricDelta(
      metric,
      bSample ? bSample.value : null,
      cSample ? cSample.value : null,
      bSample ? bSample.rating : null,
      cSample ? cSample.rating : null,
      config
    );
    deltas[metric] = delta;
    if (delta.trend === 'regressed') hasRegressed = true;
    else if (delta.trend === 'improved') hasImproved = true;
  }

  const overallTrend: ComparisonTrend = hasRegressed
    ? 'regressed'
    : hasImproved
      ? 'improved'
      : 'same';

  return { deltas, overallTrend };
}

function buildSummaryComparison(
  kind: 'recording' | 'deep-scan',
  baselineSummary: VitalsSummary,
  currentSummary: VitalsSummary,
  entries: ComparedEntry[],
  config: VitalsCollectorConfig
): VitalsComparisonResult {
  const summaryDeltas = {} as Record<CoreVitalName, MetricDelta>;
  for (const metric of CORE_VITAL_NAMES) {
    const b = baselineSummary[metric];
    const c = currentSummary[metric];
    summaryDeltas[metric] = computeMetricDelta(
      metric,
      b.p75,
      c.p75,
      b.rating,
      c.rating,
      config
    );
  }

  return {
    kind,
    baselineSummary,
    currentSummary,
    summaryDeltas,
    entries,
    regressedCount: entries.filter((e) => e.overallTrend === 'regressed').length,
    improvedCount: entries.filter((e) => e.overallTrend === 'improved').length,
    newCount: entries.filter((e) => e.status === 'new').length,
    removedCount: entries.filter((e) => e.status === 'removed').length,
    config,
  };
}

/**
 * Compares two Recording flow runs by stepId first, falling back to stepOrder
 * for matching steps across separate recordings of the same flow.
 * Unmatched steps are flagged as `new` or `removed`.
 */
export function compareRecordingRuns(
  baselineSteps: readonly StepVitalsRecord[],
  currentSteps: readonly StepVitalsRecord[],
  partialConfig: Partial<VitalsCollectorConfig> = {}
): VitalsComparisonResult {
  const config: VitalsCollectorConfig = { ...DEFAULT_VITALS_CONFIG, ...partialConfig };
  const usedBaselineIndices = new Set<number>();
  const baselineById = new Map<string, number>();
  const baselineByOrder = new Map<number, number>();

  baselineSteps.forEach((step, idx) => {
    if (step.stepId) baselineById.set(step.stepId, idx);
    baselineByOrder.set(step.stepOrder, idx);
  });

  const entries: ComparedEntry[] = [];

  for (const cur of currentSteps) {
    let matchedIdx = baselineById.get(cur.stepId);
    if (matchedIdx === undefined || usedBaselineIndices.has(matchedIdx)) {
      matchedIdx = baselineByOrder.get(cur.stepOrder);
    }

    if (matchedIdx !== undefined && !usedBaselineIndices.has(matchedIdx)) {
      usedBaselineIndices.add(matchedIdx);
      const base = baselineSteps[matchedIdx]!;
      const { deltas, overallTrend } = buildDeltasForPair(base, cur, config);
      entries.push({
        key: cur.stepId,
        label: cur.stepLabel || `Step ${cur.stepOrder}`,
        pageUrl: cur.pagePathname || cur.pageUrl,
        status: 'matched',
        baselineNavType: base.navigationType,
        currentNavType: cur.navigationType,
        deltas,
        overallTrend,
      });
    } else {
      const { deltas } = buildDeltasForPair(undefined, cur, config);
      entries.push({
        key: cur.stepId,
        label: cur.stepLabel || `Step ${cur.stepOrder}`,
        pageUrl: cur.pagePathname || cur.pageUrl,
        status: 'new',
        baselineNavType: null,
        currentNavType: cur.navigationType,
        deltas,
        overallTrend: 'same',
      });
    }
  }

  baselineSteps.forEach((base, idx) => {
    if (usedBaselineIndices.has(idx)) return;
    const { deltas } = buildDeltasForPair(base, undefined, config);
    entries.push({
      key: base.stepId,
      label: base.stepLabel || `Step ${base.stepOrder}`,
      pageUrl: base.pagePathname || base.pageUrl,
      status: 'removed',
      baselineNavType: base.navigationType,
      currentNavType: null,
      deltas,
      overallTrend: 'same',
    });
  });

  return buildSummaryComparison(
    'recording',
    summarizeStepVitals(baselineSteps),
    summarizeStepVitals(currentSteps),
    entries,
    config
  );
}

function normalizeUrlMatchKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') || '/';
  } catch {
    return url.trim().replace(/\/+$/, '') || '/';
  }
}

/**
 * Compares two Deep Scan runs page-wise, matching pages by normalized URL.
 */
export function compareDeepScanRuns(
  baselinePages: readonly PageVitalsRecord[],
  currentPages: readonly PageVitalsRecord[],
  partialConfig: Partial<VitalsCollectorConfig> = {}
): VitalsComparisonResult {
  const config: VitalsCollectorConfig = { ...DEFAULT_VITALS_CONFIG, ...partialConfig };
  const usedBaseline = new Set<number>();
  const baselineByUrl = new Map<string, number>();

  baselinePages.forEach((page, idx) => {
    const key = normalizeUrlMatchKey(page.pageUrl);
    if (!baselineByUrl.has(key)) {
      baselineByUrl.set(key, idx);
    }
  });

  const entries: ComparedEntry[] = [];

  for (const cur of currentPages) {
    const urlKey = normalizeUrlMatchKey(cur.pageUrl);
    const matchedIdx = baselineByUrl.get(urlKey);
    if (matchedIdx !== undefined && !usedBaseline.has(matchedIdx)) {
      usedBaseline.add(matchedIdx);
      const base = baselinePages[matchedIdx]!;
      const { deltas, overallTrend } = buildDeltasForPair(base, cur, config);
      entries.push({
        key: urlKey,
        label: cur.pathname || cur.pageUrl,
        pageUrl: cur.pageUrl,
        status: 'matched',
        baselineNavType: base.navigationType,
        currentNavType: cur.navigationType,
        deltas,
        overallTrend,
      });
    } else {
      const { deltas } = buildDeltasForPair(undefined, cur, config);
      entries.push({
        key: urlKey,
        label: cur.pathname || cur.pageUrl,
        pageUrl: cur.pageUrl,
        status: 'new',
        baselineNavType: null,
        currentNavType: cur.navigationType,
        deltas,
        overallTrend: 'same',
      });
    }
  }

  baselinePages.forEach((base, idx) => {
    if (usedBaseline.has(idx)) return;
    const urlKey = normalizeUrlMatchKey(base.pageUrl);
    const { deltas } = buildDeltasForPair(base, undefined, config);
    entries.push({
      key: urlKey,
      label: base.pathname || base.pageUrl,
      pageUrl: base.pageUrl,
      status: 'removed',
      baselineNavType: base.navigationType,
      currentNavType: null,
      deltas,
      overallTrend: 'same',
    });
  });

  return buildSummaryComparison(
    'deep-scan',
    summarizePageVitals(baselinePages),
    summarizePageVitals(currentPages),
    entries,
    config
  );
}
