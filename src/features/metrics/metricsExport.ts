import {
  formatVitalValue,
  summarizePageVitals,
  summarizeStepVitals,
} from './metricsUtils';
import type { VitalsComparisonResult } from './metricsCompare';
import { CORE_VITAL_NAMES, isVitalApplicableForNavigation } from './webVitalsThresholds';
import type {
  CoreVitalName,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalsEvent,
  VitalsSummary,
} from './webVitalsTypes';

export interface VitalsJsonExportPayload {
  schemaVersion: number;
  exportedAt: string;
  mode: 'recording' | 'deep-scan';
  runId: string;
  label: string;
  summary: VitalsSummary;
  steps?: StepVitalsRecord[];
  pages?: PageVitalsRecord[];
  rawEvents: VitalsEvent[];
}

function escapeCsv(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function vitalCell(
  record: StepVitalsRecord | PageVitalsRecord,
  metric: CoreVitalName
): string {
  if (!isVitalApplicableForNavigation(metric, record.navigationType)) {
    return 'N/A';
  }
  const sample =
    metric === 'LCP'
      ? record.lcp
      : metric === 'INP'
        ? record.inp
        : metric === 'CLS'
          ? record.cls
          : metric === 'FCP'
            ? record.fcp
            : record.ttfb;
  return sample ? formatVitalValue(metric, sample.value) : 'N/A';
}

export function buildRecordingVitalsJson(opts: {
  runId: string;
  label: string;
  steps: readonly StepVitalsRecord[];
  rawEvents?: readonly VitalsEvent[];
}): string {
  const payload: VitalsJsonExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    mode: 'recording',
    runId: opts.runId,
    label: opts.label,
    summary: summarizeStepVitals(opts.steps),
    steps: [...opts.steps],
    rawEvents: [...(opts.rawEvents ?? [])],
  };
  return JSON.stringify(payload, null, 2);
}

export function buildDeepScanVitalsJson(opts: {
  runId: string;
  label: string;
  pages: readonly PageVitalsRecord[];
  rawEvents?: readonly VitalsEvent[];
}): string {
  const payload: VitalsJsonExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    mode: 'deep-scan',
    runId: opts.runId,
    label: opts.label,
    summary: summarizePageVitals(opts.pages),
    pages: [...opts.pages],
    rawEvents: [...(opts.rawEvents ?? [])],
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Builds the flat CSV table required by FR-8:
 * step, page, navType, LCP, INP, CLS, FCP, TTFB, rating, longTasks
 */
export function buildVitalsCsv(
  records: readonly (StepVitalsRecord | PageVitalsRecord)[]
): string {
  const header = [
    'step',
    'page',
    'navType',
    'LCP',
    'INP',
    'CLS',
    'FCP',
    'TTFB',
    'rating',
    'longTasks',
  ].join(',');

  const rows = records.map((rec, idx) => {
    const isStep = 'stepOrder' in rec;
    const stepLabel = isStep
      ? `${rec.stepOrder}: ${rec.stepLabel ?? rec.stepId}`
      : `Page ${idx + 1}`;
    const page = isStep ? rec.pagePathname || rec.pageUrl : rec.pageUrl;
    const longTaskCount = rec.longTasks?.count ?? 0;

    return [
      stepLabel,
      page,
      rec.navigationType,
      vitalCell(rec, 'LCP'),
      vitalCell(rec, 'INP'),
      vitalCell(rec, 'CLS'),
      vitalCell(rec, 'FCP'),
      vitalCell(rec, 'TTFB'),
      rec.overallRating ?? 'N/A',
      longTaskCount,
    ]
      .map(escapeCsv)
      .join(',');
  });

  return [header, ...rows].join('\n');
}

export function buildComparisonJson(
  comparison: VitalsComparisonResult,
  meta: { baselineRunId: string; currentRunId: string }
): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      ...meta,
      ...comparison,
    },
    null,
    2
  );
}

export function buildComparisonCsv(comparison: VitalsComparisonResult): string {
  const metricCols = CORE_VITAL_NAMES.flatMap((m) => [
    `${m}_baseline`,
    `${m}_current`,
    `${m}_deltaAbs`,
    `${m}_deltaPct`,
    `${m}_trend`,
  ]);
  const header = ['scope', 'label', 'page', 'status', ...metricCols, 'overallTrend'].join(',');

  const summaryCells = CORE_VITAL_NAMES.flatMap((m) => {
    const d = comparison.summaryDeltas[m];
    return [
      d.baseline ?? 'N/A',
      d.current ?? 'N/A',
      d.deltaAbs ?? 'N/A',
      d.deltaPct !== null ? `${d.deltaPct}%` : 'N/A',
      d.trend,
    ];
  });

  const summaryRow = [
    'summary_p75',
    'Session p75 Summary',
    '-',
    'matched',
    ...summaryCells,
    Object.values(comparison.summaryDeltas).some((d) => d.trend === 'regressed')
      ? 'regressed'
      : Object.values(comparison.summaryDeltas).some((d) => d.trend === 'improved')
        ? 'improved'
        : 'same',
  ]
    .map(escapeCsv)
    .join(',');

  const entryRows = comparison.entries.map((entry) => {
    const cells = CORE_VITAL_NAMES.flatMap((m) => {
      const d = entry.deltas[m];
      return [
        d.baseline ?? 'N/A',
        d.current ?? 'N/A',
        d.deltaAbs ?? 'N/A',
        d.deltaPct !== null ? `${d.deltaPct}%` : 'N/A',
        d.trend,
      ];
    });
    return [
      comparison.kind === 'recording' ? 'step' : 'page',
      entry.label,
      entry.pageUrl,
      entry.status,
      ...cells,
      entry.overallTrend,
    ]
      .map(escapeCsv)
      .join(',');
  });

  return [header, summaryRow, ...entryRows].join('\n');
}
