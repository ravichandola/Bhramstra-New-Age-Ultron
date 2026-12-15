import { Card, Note } from '@bhramastra/ui';
import type { FunctionalRunner } from '../../application/ports';
import { when } from '../../domain/time';
import { H2 } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { duration, ReportLink, RunStatusBadge } from './RunResults';

/** On Reports, under `pnpm admin:dev`: the newest functional test runs on this computer, with their reports. */
export function LocalRunsSection({ runner }: { runner: FunctionalRunner }) {
  const runs = useLoad(() => runner.runs(10), [runner]);
  return (
    <Card as="section" aria-labelledby="local-runs" className="gap-3" data-testid="local-runs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="local-runs" className={H2}>Functional tests (this computer)</h2>
        <a href="#/functional" className="text-[13px] font-semibold text-accent-text underline">Run functional tests</a>
      </div>
      {runs.error && <Note tone="error">{runs.error}</Note>}
      {runs.data?.runs.length === 0 && <Note>No functional test runs on this computer yet.</Note>}
      {!!runs.data?.runs.length && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {runs.data.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2.5 text-[13px]">
              <RunStatusBadge status={r.status} />
              <span className="font-semibold text-text">{when(r.startedAt)}</span>
              <span className="text-muted">{r.specs.length ? `${r.specs.length} ${r.specs.length === 1 ? 'file' : 'files'}` : 'All tests'}</span>
              <span className="text-muted">{r.counts.passed}/{r.counts.total} passed{r.counts.failed ? `, ${r.counts.failed} failed` : ''}</span>
              <span className="text-muted">{duration(r.durationMs)}</span>
              {r.hasReport && <ReportLink href={runner.reportUrl(r.id)} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
