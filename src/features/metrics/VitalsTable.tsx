import { ThemedSelect } from '../ui/ThemedSelect';
import { useMemo, useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import { formatVitalValue, rateMetric } from './metricsUtils';
import { RATING_BADGE_CLASS, RATING_LABEL } from './WebVitalsCards';
import { isSpaNavigation } from './webVitalsThresholds';
import type { CoreVitalName, MetricRating, PageVitalsRecord, StepVitalsRecord } from './webVitalsTypes';

function MetricValue({ metric, value }: { metric: CoreVitalName; value?: number | null }) {
  const rating = rateMetric(metric, value);
  const color = rating === 'good' ? 'text-success' : rating === 'needs-improvement' ? 'text-warning' : rating === 'poor' ? 'text-danger' : 'text-muted';
  return <span title={rating ? `${metric}: ${rating.replaceAll('-', ' ')}` : 'No applicable measurement recorded'} className={`whitespace-nowrap font-mono text-[11px] font-medium tabular-nums ${color}`}>
    {formatVitalValue(metric, value)}
  </span>;
}

export type VitalsRowRecord = StepVitalsRecord | PageVitalsRecord;

interface VitalsTableProps {
  records: readonly VitalsRowRecord[];
  selectedKey: string | null;
  onSelect: (record: VitalsRowRecord) => void;
}

export function getVitalsRecordKey(record: VitalsRowRecord): string {
  return 'stepId' in record ? record.stepId : record.pageId;
}

export function VitalsTable({ records, selectedKey, onSelect }: VitalsTableProps) {
  const [ratingFilter, setRatingFilter] = useState<'all' | MetricRating>('all');
  const [navFilter, setNavFilter] = useState<'all' | 'hard' | 'spa'>('all');

  const filtered = useMemo(() => {
    return records.filter((rec) => {
      if (ratingFilter !== 'all' && rec.overallRating !== ratingFilter) {
        return false;
      }
      if (navFilter === 'spa' && !isSpaNavigation(rec.navigationType)) {
        return false;
      }
      if (navFilter === 'hard' && isSpaNavigation(rec.navigationType)) {
        return false;
      }
      return true;
    });
  }, [records, ratingFilter, navFilter]);

  return (
    <section
      aria-labelledby="vitals-table-heading"
      className="theme-surface overflow-hidden rounded-[var(--radius-card)] border border-line bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3.5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="rounded-lg bg-accent/10 p-2 text-accent-text"><Activity size={16} aria-hidden="true" /></span>
          <div>
            <h2 id="vitals-table-heading" className="m-0 text-[13px] font-semibold tracking-tight text-text">
              Per-{records[0] && 'stepOrder' in records[0] ? 'Step' : 'Page'} Vitals
            </h2>
            <p className="mb-0 mt-0.5 text-[11px] text-muted">{filtered.length} of {records.length} {records.length === 1 ? 'entry' : 'entries'} · Select a row to inspect</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <ThemedSelect
            id="vitals-rating-filter"
            ariaLabel="Filter by vitals rating"
            testId="vitals-rating-filter"
            compact
            align="right"
            value={ratingFilter}
            onChange={(v) => setRatingFilter(v as 'all' | MetricRating)}
            options={[
              { value: 'all', label: 'All ratings' },
              { value: 'good', label: 'Good' },
              { value: 'needs-improvement', label: 'Needs improvement' },
              { value: 'poor', label: 'Poor' },
            ]}
          />

          <ThemedSelect
            id="vitals-nav-filter"
            ariaLabel="Filter by navigation type"
            testId="vitals-nav-filter"
            compact
            align="right"
            value={navFilter}
            onChange={(v) => setNavFilter(v as 'all' | 'hard' | 'spa')}
            options={[
              { value: 'all', label: 'All navigations' },
              { value: 'hard', label: 'Page loads', description: 'Full page navigations' },
              { value: 'spa', label: 'In-app (SPA)', description: 'Soft route changes without reload' },
            ]}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div data-testid="vitals-table-empty" className="flex flex-col items-start gap-2 px-3.5 py-4 text-[12px] text-muted">
          <p className="m-0">No entries match the current filters.</p>
          {(ratingFilter !== 'all' || navFilter !== 'all') && (
            <button
              type="button"
              onClick={() => { setRatingFilter('all'); setNavFilter('all'); }}
              className="rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1 text-[11.5px] font-semibold text-accent-text hover:border-accent"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11.5px]" data-testid="vitals-breakdown-table">
            <thead>
              <tr className="border-b border-line bg-accent/5 text-left text-[10px] uppercase tracking-[0.08em] text-muted">
                <th className="px-2.5 py-2 font-semibold">Target</th>
                <th className="px-2 py-2 font-semibold">Nav</th>
                <th className="px-2 py-2 text-right font-semibold">LCP</th>
                <th className="px-2 py-2 text-right font-semibold">INP</th>
                <th className="px-2 py-2 text-right font-semibold">CLS</th>
                <th className="px-2 py-2 text-right font-semibold">Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((rec) => {
                const key = getVitalsRecordKey(rec);
                const isStep = 'stepOrder' in rec;
                const isSpa = isSpaNavigation(rec.navigationType);
                const selected = selectedKey === key;

                return (
                  <tr
                    key={key}
                    data-testid={`vitals-row-${key}`}
                    onClick={() => onSelect(rec)}
                    className={`cursor-pointer transition-colors hover:bg-accent/5 focus-within:bg-accent/5 motion-reduce:transition-none ${
                      selected ? 'bg-accent/10 shadow-[inset_3px_0_0_var(--accent)]' : 'even:bg-bg/40'
                    }`}
                  >
                    <td className="max-w-[220px] px-3 py-3">
                      <button type="button" aria-pressed={selected} onClick={(event) => { event.stopPropagation(); onSelect(rec); }}
                        title={isStep ? `#${rec.stepOrder} ${rec.stepLabel ?? rec.pagePathname}` : rec.pathname || rec.pageUrl}
                        className={`flex w-full min-w-0 items-center gap-2 text-left text-[12px] font-medium focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${selected ? 'text-accent-text' : 'text-text'}`}>
                        <span className="truncate">{isStep ? `#${rec.stepOrder} ${rec.stepLabel ?? rec.pagePathname}` : rec.pathname || rec.pageUrl}</span>
                        <ArrowUpRight size={12} aria-hidden="true" className="shrink-0 text-accent-text" />
                      </button>
                    </td>
                    <td className="px-2 py-3">
                      <span className="inline-block whitespace-nowrap rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-medium text-muted">{isSpa ? 'SPA' : rec.navigationType === 'navigate' ? 'Page load' : rec.navigationType}</span>
                    </td>
                    <td className="px-2 py-3 text-right"><MetricValue metric="LCP" value={isSpa ? null : rec.lcp?.value} /></td>
                    <td className="px-2 py-3 text-right"><MetricValue metric="INP" value={rec.inp?.value} /></td>
                    <td className="px-2 py-3 text-right"><MetricValue metric="CLS" value={rec.cls?.value} /></td>
                    <td className="px-2 py-2 text-right">
                      {rec.overallRating ? (
                        <span
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${RATING_BADGE_CLASS[rec.overallRating]}`}
                        >
                          <span aria-hidden="true" className="h-1 w-1 rounded-full bg-current" />
                          {RATING_LABEL[rec.overallRating]}
                        </span>
                      ) : (
                        <span className="text-muted">N/A</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
