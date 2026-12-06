import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, Download, GitCompareArrows, Minus } from 'lucide-react';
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
  const [trendFilter, setTrendFilter] = useState<'all' | ComparisonTrend>('all');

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
          className="m-0 flex items-center gap-2 text-[14px] font-semibold tracking-tight text-text"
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
            className="m-0 flex items-center gap-2 text-[14px] font-semibold tracking-tight text-text"
          >
            <GitCompareArrows size={18} className="text-accent-text" aria-hidden="true" /> Run-to-Run Comparison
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

      <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-card)] border border-accent/20 bg-accent/5 p-3">
        <label className="flex min-w-0 flex-col gap-1.5 text-[11px] font-semibold text-muted">
          Baseline run
          <select
            data-testid="compare-baseline-select"
            value={resolvedBaseline.id}
            onChange={(e) => setBaselineId(e.target.value)}
            className="w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-card px-2 py-2 text-[11.5px] font-medium text-text focus-visible:outline focus-visible:outline-accent"
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-0 flex-col gap-1.5 text-[11px] font-semibold text-muted">
          Current run
          <select
            data-testid="compare-current-select"
            value={resolvedCurrent.id}
            onChange={(e) => setCurrentId(e.target.value)}
            className="w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-card px-2 py-2 text-[11.5px] font-medium text-text focus-visible:outline focus-visible:outline-accent"
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted">Baseline → Current · Lower values are better</span>
        <button type="button" onClick={() => { setBaselineId(resolvedCurrent.id); setCurrentId(resolvedBaseline.id); setExportStatus(''); }}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1.5 text-[11px] font-medium text-accent-text hover:border-accent focus-visible:outline focus-visible:outline-accent">
          <ArrowLeftRight size={13} aria-hidden="true" /> Swap runs
        </button>
      </div>
      {resolvedBaseline.id === resolvedCurrent.id && <p role="status" className="m-0 rounded-[var(--radius-btn)] bg-warning/10 p-2 text-[11px] text-warning">Both selectors point to the same run. Choose different runs to see changes.</p>}

      {/* Summary p75 comparison */}
      <div className="grid grid-cols-2 gap-2">
        {CORE_VITAL_NAMES.map((metric) => {
          const delta = comparison.summaryDeltas[metric];
          const sign =
            delta.deltaPct !== null && delta.deltaPct > 0 ? '+' : '';
          const comparable = delta.baseline !== null && delta.current !== null;
          const TrendIcon = delta.trend === 'improved' ? ArrowDownRight : delta.trend === 'regressed' ? ArrowUpRight : Minus;
          const scale = Math.max(delta.baseline ?? 0, delta.current ?? 0, 0.001);
          return (
            <div
              key={metric}
              data-testid={`compare-summary-${metric}`}
              className="min-w-0 rounded-[var(--radius-card)] border border-line bg-bg p-3 text-[11px]"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-text">{metric} p75</span>
                <span
                  className={`rounded-full border px-1.5 py-0 text-[10px] font-semibold ${TREND_BADGE_CLASS[comparable ? delta.trend : 'same']}`}
                >
                  {comparable ? delta.trend : 'Unavailable'}
                </span>
              </div>
              <div className={`my-3 flex items-center gap-1.5 font-mono text-[23px] font-bold tracking-tight ${comparable && delta.trend === 'improved' ? 'text-success' : comparable && delta.trend === 'regressed' ? 'text-danger' : 'text-muted'}`}>
                <TrendIcon size={20} aria-hidden="true" />
                {delta.deltaPct !== null ? `${sign}${delta.deltaPct}%` : 'N/A'}
              </div>
              <div className="space-y-2">
                {([{ label: 'Baseline', value: delta.baseline, color: 'bg-muted/50' }, { label: 'Current', value: delta.current, color: 'bg-accent' }] as const).map((item) => (
                  <div key={item.label}>
                    <div className="mb-1 flex flex-wrap justify-between gap-x-2 text-[10px]">
                      <span className="text-muted">{item.label}</span><span className="font-mono tabular-nums text-text">{formatVitalValue(metric, item.value)}</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
                      <div className={`h-full rounded-full ${item.color} transition-[width] duration-200 motion-reduce:transition-none`} style={{ width: `${item.value === null ? 0 : Math.max(0, item.value / scale * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[12px] font-semibold text-text">Page &amp; step changes</h3>
        <div role="group" aria-label="Filter comparison trends" className="flex flex-wrap gap-1">
          {(['all', 'improved', 'regressed', 'same'] as const).map((filter) => (
            <button key={filter} type="button" aria-pressed={trendFilter === filter} onClick={() => setTrendFilter(filter)}
              className={`rounded-full border px-2 py-1 text-[10px] font-medium capitalize focus-visible:outline focus-visible:outline-accent ${trendFilter === filter ? 'border-accent bg-accent/10 text-accent-text' : 'border-line bg-bg text-muted hover:border-accent'}`}>
              {filter === 'same' ? 'Unchanged' : filter}
            </button>
          ))}
        </div>
      </div>
      {/* Per-step / per-page delta table */}
      <div className="overflow-x-auto rounded-[var(--radius-btn)] border border-line">
        <table className="w-full border-collapse text-[11px]" data-testid="compare-delta-table">
          <thead>
            <tr className="border-b border-line bg-accent/5 text-left text-[10px] uppercase tracking-wider text-muted">
              <th className="px-2.5 py-2.5">Step / Page</th>
              <th className="px-2.5 py-2.5">Status</th>
              <th className="px-2.5 py-2.5 text-right">LCP Δ</th>
              <th className="px-2.5 py-2.5 text-right">INP Δ</th>
              <th className="px-2.5 py-2.5 text-right">Trend</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {comparison.entries.filter((entry) => trendFilter === 'all' || entry.overallTrend === trendFilter).map((entry) => {
              const lcpDelta = entry.deltas.LCP;
              const inpDelta = entry.deltas.INP;
              return (
                <tr key={`${entry.status}-${entry.key}`} data-testid={`compare-row-${entry.key}`} className="even:bg-bg/40 hover:bg-accent/5">
                  <td className="max-w-[130px] truncate px-2.5 py-2.5 font-medium text-text">
                    <span title={entry.label}>{entry.label}</span>
                  </td>
                  <td className="px-2.5 py-2.5">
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
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-text">
                    {lcpDelta.deltaPct !== null
                      ? `${lcpDelta.deltaPct > 0 ? '+' : ''}${lcpDelta.deltaPct}%`
                      : 'N/A'}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-text">
                    {inpDelta.deltaPct !== null
                      ? `${inpDelta.deltaPct > 0 ? '+' : ''}${inpDelta.deltaPct}%`
                      : 'N/A'}
                  </td>
                  <td className="px-2.5 py-2.5 text-right">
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
            {!comparison.entries.some((entry) => trendFilter === 'all' || entry.overallTrend === trendFilter) && <tr><td colSpan={5} className="p-4 text-center text-[11px] text-muted">No entries match this filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
