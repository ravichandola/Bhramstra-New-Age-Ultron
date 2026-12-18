import { Note } from '@bhramastra/ui';
import { useState } from 'react';
import type { FunctionalRun } from '../../domain/functionalTests';
import { when } from '../../domain/time';
import { duration, FilterBar, ReportLink, RunListHead, RUN_COLS, RunStatusBadge } from './RunResults';

type HistoryFilter = 'all' | 'passed' | 'failed' | 'other';
const bucketOf = (r: FunctionalRun): Exclude<HistoryFilter, 'all'> => (r.status === 'passed' ? 'passed' : r.status === 'failed' ? 'failed' : 'other');

/** The runs on this computer as an aligned table with result filters. Pass `onOpen` to make each date open that run. */
export function RunHistory({ runs, shown, onOpen, reportUrl }: {
  runs: readonly FunctionalRun[];
  shown?: string | null;
  onOpen?: (id: string) => void;
  reportUrl: (id: string) => string;
}) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const n = (f: Exclude<HistoryFilter, 'all'>) => runs.filter((r) => bucketOf(r) === f).length;
  const visible = runs.filter((r) => filter === 'all' || bucketOf(r) === filter);
  if (!runs.length) return <Note>No runs yet. Choose tests and press Run.</Note>;
  return (
    <div className="flex flex-col gap-3">
      <FilterBar
        label="Filter runs by result"
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All', count: runs.length },
          { id: 'passed', label: 'Passed', count: n('passed') },
          { id: 'failed', label: 'Failed', count: n('failed') },
          { id: 'other', label: 'Other', count: n('other') },
        ]}
      />
      {!visible.length && <Note>No runs match this filter.</Note>}
      {!!visible.length && (
        <div className="overflow-hidden rounded-[var(--radius-btn)] border border-line">
          <RunListHead />
          <ul className="m-0 flex list-none flex-col p-0" data-testid="ft-history-list">
            {visible.map((r) => (
              <li key={r.id} className={`${RUN_COLS} border-b border-line px-3.5 py-2.5 text-[13px] transition-colors last:border-b-0 hover:bg-accent/5 max-md:flex max-md:flex-wrap max-md:gap-2.5 ${r.id === shown ? 'bg-accent/10' : ''}`}>
                <span><RunStatusBadge status={r.status} /></span>
                {onOpen ? (
                  <button type="button" className="cursor-pointer text-left font-semibold text-text hover:text-accent-text" onClick={() => onOpen(r.id)} aria-current={r.id === shown || undefined}>
                    {when(r.startedAt)}
                  </button>
                ) : (
                  <span className="font-semibold text-text">{when(r.startedAt)}</span>
                )}
                <span className="text-muted">{r.specs.length ? `${r.specs.length} ${r.specs.length === 1 ? 'file' : 'files'}` : 'All tests'}</span>
                <span className="text-muted">{r.counts.passed}/{r.counts.total} passed{r.counts.failed ? `, ${r.counts.failed} failed` : ''}</span>
                <span className="tabular-nums text-muted">{duration(r.durationMs)}</span>
                <span className="justify-self-end">{r.hasReport && <ReportLink href={reportUrl(r.id)} />}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
