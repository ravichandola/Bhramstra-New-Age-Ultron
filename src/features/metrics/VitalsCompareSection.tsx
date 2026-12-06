import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { downloadFile } from '../../services/exportService';
import { compareDeepScanRuns, compareRecordingRuns } from './metricsCompare';
import { buildComparisonCsv, buildComparisonJson } from './metricsExport';
import { formatVitalValue } from './metricsUtils';
import { CORE_VITAL_NAMES } from './webVitalsThresholds';
import type {
  ComparisonTrend,
  PageVitalsRecord,
  StepVitalsRecord,
} from './webVitalsTypes';

export interface ComparableRunOption {
  id: string;
  label: string;
  timestamp: number;
  kind: 'recording' | 'deep-scan';
  steps?: StepVitalsRecord[];
  pages?: PageVitalsRecord[];
}

const TREND_BADGE_CLASS: Record<ComparisonTrend, string> = {
  improved: 'border-success/40 bg-success/10 text-success',
  regressed: 'border-danger/40 bg-danger/10 text-danger',
  same: 'border-line bg-bg text-muted',
};

const STATUS_BADGE_CLASS = {
  matched: 'border-line bg-bg text-muted',
  new: 'border-accent/40 bg-accent/10 text-accent-text',
  removed: 'border-warning/40 bg-warning/10 text-warning',
};

interface VitalsCompareSectionProps {
  runs: readonly ComparableRunOption[];
  defaultCurrentId?: string;
}

export function VitalsCompareSection({
  runs,
  defaultCurrentId,
}: VitalsCompareSectionProps) {
  const [currentId, setCurrentId] = useState<string>(
    defaultCurrentId ?? runs[0]?.id ?? ''
  );
  const [baselineId, setBaselineId] = useState<string>(
    runs[1]?.id ?? runs[0]?.id ?? ''
  );
  const [exportStatus, setExportStatus] = useState<string>('');

  const resolvedCurrent =
    runs.find((r) => r.id === currentId) ?? runs[0];
  const resolvedBaseline =
    runs.find((r) => r.id === baselineId) ??
    runs.find((r) => r.id !== resolvedCurrent?.id) ??
    runs[0];

  const comparison = useMemo(() => {
    if (!resolvedCurrent || !resolvedBaseline) return null;
    if (resolvedCurrent.kind === 'recording') {
      return compareRecordingRuns(
        resolvedBaseline.steps ?? [],
        resolvedCurrent.steps ?? []
      );
    }
    return compareDeepScanRuns(
      resolvedBaseline.pages ?? [],
      resolvedCurrent.pages ?? []
    );
  }, [resolvedCurrent, resolvedBaseline]);

  if (runs.length < 2 || !comparison || !resolvedCurrent || !resolvedBaseline) {
    return (
      <section
        aria-labelledby="vitals-compare-heading"
        data-testid="vitals-compare-empty"
        className="theme-surface rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <h2
          id="vitals-compare-heading"
          className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
        >
          Run-to-Run Comparison
        </h2>
        <p className="mb-0 mt-1.5 text-[12px] text-muted">
          Record or run at least two sessions/scans to compare p75 and per-step deltas.
        </p>
      </section>
    );
  }

  const handleExportCompare = async (ext: 'csv' | 'json') => {
    const filename = `bhramastra-compare-${resolvedBaseline.id.slice(0, 6)}-vs-${resolvedCurrent.id.slice(0, 6)}.${ext}`;
    const content =
      ext === 'csv'
        ? buildComparisonCsv(comparison)
        : buildComparisonJson(comparison, {
            baselineRunId: resolvedBaseline.id,
            currentRunId: resolvedCurrent.id,
          });
    await downloadFile(
      filename,
      content,
      ext === 'csv' ? 'text/csv;charset=utf-8' : 'application/json'
    );
    setExportStatus(`Exported ${filename}`);
  };

  return (
    <section
      aria-labelledby="vitals-compare-heading"
      data-testid="vitals-compare-section"
      className="theme-surface flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="vitals-compare-heading"
            className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
          >
            Run-to-Run Comparison
          </h2>
          <p className="m-0 mt-0.5 text-[11px] text-muted">
            Single-run, noise possible (±{comparison.config.compareTolerancePct}% tolerance band)
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="export-compare-csv"
            onClick={() => void handleExportCompare('csv')}
            className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] font-medium text-text hover:border-accent"
          >
            <Download size={12} aria-hidden="true" />
            Compare CSV
          </button>
          <button
            type="button"
            data-testid="export-compare-json"
            onClick={() => void handleExportCompare('json')}
            className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] font-medium text-text hover:border-accent"
          >
            <Download size={12} aria-hidden="true" />
            Compare JSON
          </button>
        </div>
      </div>

      {exportStatus && (
        <p role="status" className="m-0 text-[11px] text-success">
          {exportStatus}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-[11px] text-muted">
          Baseline run
          <select
            data-testid="compare-baseline-select"
            value={resolvedBaseline.id}
            onChange={(e) => setBaselineId(e.target.value)}
            className="rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1.5 text-[11.5px] text-text"
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] text-muted">
          Current run
          <select
            data-testid="compare-current-select"
            value={resolvedCurrent.id}
            onChange={(e) => setCurrentId(e.target.value)}
            className="rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1.5 text-[11.5px] text-text"
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Summary p75 comparison */}
      <div className="grid grid-cols-2 gap-2">
        {CORE_VITAL_NAMES.map((metric) => {
          const delta = comparison.summaryDeltas[metric];
          const sign =
            delta.deltaPct !== null && delta.deltaPct > 0 ? '+' : '';
          return (
            <div
              key={metric}
              data-testid={`compare-summary-${metric}`}
              className="rounded-[var(--radius-btn)] border border-line bg-bg p-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-text">{metric} p75</span>
                <span
                  className={`rounded-full border px-1.5 py-0 text-[10px] font-semibold ${TREND_BADGE_CLASS[delta.trend]}`}
                >
                  {delta.trend}
                </span>
              </div>
              <div className="mt-1 font-mono tabular-nums text-text">
                {formatVitalValue(metric, delta.baseline)} →{' '}
                {formatVitalValue(metric, delta.current)}
              </div>
              <div className="font-mono text-[10.5px] text-muted">
                {delta.deltaPct !== null ? `${sign}${delta.deltaPct}%` : 'N/A'}
              </div>
            </div>
          );
        })}
      </div>

      {/* Per-step / per-page delta table */}
      <div className="overflow-x-auto rounded-[var(--radius-btn)] border border-line">
        <table className="w-full border-collapse text-[11px]" data-testid="compare-delta-table">
          <thead>
            <tr className="border-b border-line bg-bg text-left text-[10px] uppercase tracking-wider text-muted">
              <th className="px-2 py-1.5">Step / Page</th>
              <th className="px-2 py-1.5">Status</th>
              <th className="px-2 py-1.5 text-right">LCP Δ</th>
              <th className="px-2 py-1.5 text-right">INP Δ</th>
              <th className="px-2 py-1.5 text-right">Trend</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {comparison.entries.map((entry) => {
              const lcpDelta = entry.deltas.LCP;
              const inpDelta = entry.deltas.INP;
              return (
                <tr key={`${entry.status}-${entry.key}`} data-testid={`compare-row-${entry.key}`}>
                  <td className="max-w-[130px] truncate px-2 py-1.5 font-medium text-text">
                    {entry.label}
                  </td>
                  <td className="px-2 py-1.5">
                    {entry.status !== 'matched' ? (
                      <span
                        data-testid={`compare-status-${entry.status}`}
                        className={`inline-block rounded-full border px-1.5 py-0 text-[10px] font-semibold ${STATUS_BADGE_CLASS[entry.status]}`}
                      >
                        {entry.status}
                      </span>
                    ) : (
                      <span className="text-[10.5px] text-muted">matched</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums text-text">
                    {lcpDelta.deltaPct !== null
                      ? `${lcpDelta.deltaPct > 0 ? '+' : ''}${lcpDelta.deltaPct}%`
                      : 'N/A'}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums text-text">
                    {inpDelta.deltaPct !== null
                      ? `${inpDelta.deltaPct > 0 ? '+' : ''}${inpDelta.deltaPct}%`
                      : 'N/A'}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <span
                      data-testid={`compare-trend-${entry.overallTrend}`}
                      className={`inline-block rounded-full border px-1.5 py-0 text-[10px] font-semibold ${TREND_BADGE_CLASS[entry.overallTrend]}`}
                    >
                      {entry.overallTrend}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
