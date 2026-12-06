import { useMemo, useState } from 'react';
import { formatVitalValue } from './metricsUtils';
import { RATING_BADGE_CLASS, RATING_LABEL } from './WebVitalsCards';
import { isSpaNavigation } from './webVitalsThresholds';
import type { MetricRating, PageVitalsRecord, StepVitalsRecord } from './webVitalsTypes';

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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <h2
          id="vitals-table-heading"
          className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
        >
          Per-{records[0] && 'stepOrder' in records[0] ? 'Step' : 'Page'} Vitals
        </h2>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Filter by vitals rating"
            data-testid="vitals-rating-filter"
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value as 'all' | MetricRating)}
            className="rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] text-text"
          >
            <option value="all">All ratings</option>
            <option value="good">Good</option>
            <option value="needs-improvement">Needs impr.</option>
            <option value="poor">Poor</option>
          </select>

          <select
            aria-label="Filter by navigation type"
            data-testid="vitals-nav-filter"
            value={navFilter}
            onChange={(e) => setNavFilter(e.target.value as 'all' | 'hard' | 'spa')}
            className="rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] text-text"
          >
            <option value="all">All navs</option>
            <option value="hard">Hard nav</option>
            <option value="spa">SPA soft</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p data-testid="vitals-table-empty" className="m-0 px-3.5 py-4 text-[12px] text-muted">
          No entries match the current filters.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11.5px]" data-testid="vitals-breakdown-table">
            <thead>
              <tr className="border-b border-line bg-bg/60 text-left text-[10.5px] uppercase tracking-wider text-muted">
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
                    className={`cursor-pointer transition-colors hover:bg-bg/80 ${
                      selected ? 'bg-accent/10' : ''
                    }`}
                  >
                    <td className="max-w-[130px] truncate px-2.5 py-2 font-medium text-text">
                      {isStep
                        ? `#${rec.stepOrder} ${rec.stepLabel ?? rec.pagePathname}`
                        : rec.pathname || rec.pageUrl}
                    </td>
                    <td className="px-2 py-2 font-mono text-[10.5px] text-muted">
                      {isSpa ? 'spa' : rec.navigationType}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-text">
                      {isSpa ? 'N/A' : formatVitalValue('LCP', rec.lcp?.value)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-text">
                      {formatVitalValue('INP', rec.inp?.value)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-text">
                      {formatVitalValue('CLS', rec.cls?.value)}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {rec.overallRating ? (
                        <span
                          className={`inline-block rounded-full border px-1.5 py-0 text-[10px] font-semibold ${RATING_BADGE_CLASS[rec.overallRating]}`}
                        >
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
