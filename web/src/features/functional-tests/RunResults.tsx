import { Badge, Note, type BadgeTone } from '@bhramastra/ui';
import { CircleCheck, CircleMinus, CircleX, ExternalLink, Search } from 'lucide-react';
import { useState } from 'react';
import { progressText, STATUS_LABEL, type FunctionalRun, type RunStatus, type TestEvent } from '../../domain/functionalTests';

export const STATUS_TONE: Record<RunStatus, BadgeTone> = {
  preparing: 'accent',
  running: 'accent',
  passed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  error: 'danger',
  interrupted: 'warning',
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  return <Badge tone={STATUS_TONE[status]} data-testid="functional-run-status">{STATUS_LABEL[status]}</Badge>;
}

/** `75 s` or `3 min 5 s`. */
export function duration(ms: number | null): string {
  if (ms === null) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function ReportLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener" className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-[12.5px] font-semibold text-accent-text no-underline transition-colors hover:bg-accent/10">
      Open report <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

/** Column layout shared by the run lists, so every row lines up under its heading. */
export const RUN_COLS = 'grid grid-cols-[104px_minmax(120px,1.3fr)_minmax(90px,1fr)_minmax(100px,1fr)_90px_150px] items-center gap-x-4';
export const HEAD_ROW = 'hidden border-b border-line bg-bg px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted md:grid';

export function RunListHead() {
  return (
    <div aria-hidden="true" className={`${RUN_COLS} ${HEAD_ROW}`}>
      <span>Status</span><span>Started</span><span>Scope</span><span>Result</span><span>Time</span><span className="text-right">Report</span>
    </div>
  );
}

export interface FilterOption<T extends string> { id: T; label: string; count: number }

/** Filter chips with counts, and an optional search box. Chips are toggle buttons; one is always on. */
export function FilterBar<T extends string>({ label, options, value, onChange, search }: {
  label: string;
  options: readonly FilterOption<T>[];
  value: T;
  onChange: (next: T) => void;
  search?: { value: string; onChange: (next: string) => void; placeholder: string };
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
            className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-semibold transition-colors ${value === o.id ? 'border-accent/60 bg-accent/10 text-text' : 'border-line bg-card text-muted hover:text-text'}`}
          >
            {o.label}
            <span className="rounded-full bg-line px-1.5 font-mono text-[10.5px] font-medium">{o.count}</span>
          </button>
        ))}
      </div>
      {search && (
        <label className="relative ml-auto flex min-w-[200px] items-center">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 text-muted" />
          <input
            type="search"
            aria-label={search.placeholder}
            placeholder={search.placeholder}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            className="w-full rounded-full border border-line bg-bg py-1.5 pl-8 pr-3 text-[12.5px] text-text placeholder:text-muted"
          />
        </label>
      )}
    </div>
  );
}

type TestEnd = Extract<TestEvent, { type: 'testEnd' }>;

const ICON = {
  passed: <CircleCheck size={15} aria-label="Passed" className="shrink-0 text-success" />,
  skipped: <CircleMinus size={15} aria-label="Skipped" className="shrink-0 text-muted" />,
  failed: <CircleX size={15} aria-label="Failed" className="shrink-0 text-danger" />,
};

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'success' | 'danger' }) {
  const color = tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-text';
  return (
    <div className="flex flex-col gap-0.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3.5 py-2.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</span>
      <span className={`text-[20px] font-bold leading-tight ${color}`}>{value}</span>
    </div>
  );
}

/** Passed and failed share of the run, as one bar. */
function ProgressBar({ run }: { run: FunctionalRun }) {
  const { total, passed, failed } = run.counts;
  if (!total) return null;
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
      <div className="bg-success transition-[width] duration-500" style={{ width: `${(passed / total) * 100}%` }} />
      <div className="bg-danger transition-[width] duration-500" style={{ width: `${(failed / total) * 100}%` }} />
    </div>
  );
}

/** One run: where it is, each finished test, what failed and the report. */
type TestFilter = 'all' | 'passed' | 'failed' | 'skipped';
const outcomeOf = (t: TestEnd): Exclude<TestFilter, 'all'> => (t.status === 'passed' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed');

export function RunResults({ run, tests, reportUrl }: { run: FunctionalRun; tests: readonly TestEnd[]; reportUrl: string }) {
  const [filter, setFilter] = useState<TestFilter>('all');
  const [query, setQuery] = useState('');
  const n = (f: Exclude<TestFilter, 'all'>) => tests.filter((t) => outcomeOf(t) === f).length;
  const q = query.trim().toLowerCase();
  const shown = tests.filter((t) => (filter === 'all' || outcomeOf(t) === filter) && (!q || `${t.title} ${t.file}`.toLowerCase().includes(q)));
  return (
    <div className="flex flex-col gap-3" data-testid="functional-run">
      <div className="flex flex-wrap items-center gap-2.5">
        <RunStatusBadge status={run.status} />
        <span role="status" className="text-[13px] text-text" data-testid="functional-progress">{progressText(run)}</span>
        {run.durationMs !== null && <span className="text-[12.5px] text-muted">{duration(run.durationMs)}</span>}
        {run.hasReport && <ReportLink href={reportUrl} />}
      </div>
      <ProgressBar run={run} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2.5">
        <Stat label="Total" value={run.counts.total} />
        <Stat label="Passed" value={run.counts.passed} tone="success" />
        <Stat label="Failed" value={run.counts.failed} tone={run.counts.failed ? 'danger' : undefined} />
        <Stat label="Skipped" value={run.counts.skipped} />
      </div>
      {run.message && <Note tone={run.status === 'error' ? 'error' : 'info'} className="whitespace-pre-wrap font-mono text-[12px]">{run.message}</Note>}
      {run.failures.length > 0 && (
        <section aria-label="Failures" className="flex flex-col gap-2">
          {run.failures.map((f, i) => (
            <div key={`${f.file}:${f.line}:${i}`} className="rounded-[var(--radius-btn)] border border-danger/40 border-l-4 border-l-danger bg-danger/10 p-3" data-testid="functional-failure">
              <p className="m-0 text-[13px] font-semibold text-text [overflow-wrap:anywhere]">{f.title}</p>
              <p className="m-0 font-mono text-[11.5px] text-muted">{f.file}:{f.line}</p>
              <pre className="m-0 mt-1.5 whitespace-pre-wrap font-mono text-[11.5px] text-danger [overflow-wrap:anywhere]">{f.message}</pre>
            </div>
          ))}
        </section>
      )}
      {tests.length > 0 && (
        <FilterBar
          label="Filter tests by result"
          value={filter}
          onChange={setFilter}
          options={[{ id: 'all', label: 'All', count: tests.length }, { id: 'passed', label: 'Passed', count: n('passed') }, { id: 'failed', label: 'Failed', count: n('failed') }, { id: 'skipped', label: 'Skipped', count: n('skipped') }]}
          search={{ value: query, onChange: setQuery, placeholder: 'Search tests or files' }}
        />
      )}
      {tests.length > 0 && shown.length === 0 && <Note>No tests match this filter.</Note>}
      {shown.length > 0 && (
        <div className="overflow-hidden rounded-[var(--radius-btn)] border border-line">
        <div aria-hidden="true" className={`${HEAD_ROW} grid-cols-[20px_minmax(0,1fr)_220px_64px] gap-x-3`}>
          <span /><span>Test</span><span>File</span><span className="text-right">Time</span>
        </div>
        <ol aria-label="Finished tests" className="m-0 flex max-h-[340px] list-none flex-col overflow-y-auto p-0">
          {shown.map((t) => (
            <li key={t.id} className="grid grid-cols-[20px_minmax(0,1fr)_64px] items-center gap-x-3 border-b border-line px-3.5 py-2 text-[12.5px] transition-colors last:border-b-0 hover:bg-accent/5 md:grid-cols-[20px_minmax(0,1fr)_220px_64px]" data-testid="functional-test">
              {t.status === 'passed' ? ICON.passed : t.status === 'skipped' ? ICON.skipped : ICON.failed}
              <span className="min-w-0 flex-1 truncate text-text" title={t.title}>{t.title}</span>
              <span className="hidden truncate font-mono text-[11px] text-muted md:block" title={t.file}>{t.file}</span>
              <span className="text-right text-[11px] tabular-nums text-muted">{duration(t.durationMs)}</span>
            </li>
          ))}
        </ol>
        </div>
      )}
    </div>
  );
}
