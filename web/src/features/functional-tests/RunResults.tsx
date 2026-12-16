import { Badge, Note, type BadgeTone } from '@bhramastra/ui';
import { CircleCheck, CircleMinus, CircleX, ExternalLink } from 'lucide-react';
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
    <a href={href} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent-text underline">
      Open report <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

type TestEnd = Extract<TestEvent, { type: 'testEnd' }>;

const ICON = {
  passed: <CircleCheck size={15} aria-label="Passed" className="shrink-0 text-success" />,
  skipped: <CircleMinus size={15} aria-label="Skipped" className="shrink-0 text-muted" />,
  failed: <CircleX size={15} aria-label="Failed" className="shrink-0 text-danger" />,
};

/** One run: where it is, each finished test, what failed and the report. */
export function RunResults({ run, tests, reportUrl }: { run: FunctionalRun; tests: readonly TestEnd[]; reportUrl: string }) {
  return (
    <div className="flex flex-col gap-3" data-testid="functional-run">
      <div className="flex flex-wrap items-center gap-2.5">
        <RunStatusBadge status={run.status} />
        <span role="status" className="text-[13px] text-text" data-testid="functional-progress">{progressText(run)}</span>
        {run.durationMs !== null && <span className="text-[12.5px] text-muted">{duration(run.durationMs)}</span>}
        {run.hasReport && <ReportLink href={reportUrl} />}
      </div>
      {run.message && <Note tone={run.status === 'error' ? 'error' : 'info'} className="whitespace-pre-wrap font-mono text-[12px]">{run.message}</Note>}
      {run.failures.length > 0 && (
        <section aria-label="Failures" className="flex flex-col gap-2">
          {run.failures.map((f, i) => (
            <div key={`${f.file}:${f.line}:${i}`} className="rounded-[var(--radius-btn)] border border-danger/40 p-2.5" data-testid="functional-failure">
              <p className="m-0 text-[13px] font-semibold text-text [overflow-wrap:anywhere]">{f.title}</p>
              <p className="m-0 font-mono text-[11.5px] text-muted">{f.file}:{f.line}</p>
              <pre className="m-0 mt-1.5 whitespace-pre-wrap font-mono text-[11.5px] text-danger [overflow-wrap:anywhere]">{f.message}</pre>
            </div>
          ))}
        </section>
      )}
      {tests.length > 0 && (
        <ol aria-label="Finished tests" className="m-0 flex list-none flex-col gap-1 p-0">
          {tests.map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-[12.5px]" data-testid="functional-test">
              {t.status === 'passed' ? ICON.passed : t.status === 'skipped' ? ICON.skipped : ICON.failed}
              <span className="min-w-0 flex-1 truncate text-text" title={t.title}>{t.title}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted">{t.file}</span>
              <span className="w-12 shrink-0 text-right text-[11px] text-muted">{duration(t.durationMs)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
