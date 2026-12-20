import { Card, Field, KpiTile, Note, Pill, Select, Table, TableEmpty, TableWrap, TBody, Td, Th, THead, Tr } from '@bhramastra/ui';
import { useState } from 'react';
import { duration, filterRuns, runPassed, type RunResultFilter, type TeamRun } from '../../domain/reports';
import { when } from '../../domain/time';
import { LoadError, Loading, ROW } from '../../shared/layout';

export const OUTCOME: Record<TeamRun['outcome'], string> = { completed: 'Completed', stopped: 'Stopped', error: 'Could not run' };

export const resultText = (run: TeamRun): string =>
  run.outcome === 'completed'
    ? `${run.passed} of ${run.total} passed${run.failed ? `, ${run.failed} failed` : ''}${run.flaky ? `, ${run.flaky} flaky` : ''}`
    : OUTCOME[run.outcome];

/** Every run the team shared, newest first, with a link to its report. */
export function RunHistory({ runs, names, error, onRetry }: { runs: TeamRun[] | null; names: ReadonlyMap<string, string>; error: string | null; onRetry: () => void }) {
  const [suite, setSuite] = useState('');
  const [result, setResult] = useState<RunResultFilter>('all');
  const all = runs ?? [];
  const shown = filterRuns(all, { suite, result });
  const suites = [...new Set(all.map((r) => r.suite))].sort();
  const passed = shown.filter(runPassed).length;

  if (error && !runs) return <LoadError what="the run history" error={error} onRetry={onRetry} />;
  if (!runs) return <Loading>Loading runs…</Loading>;
  if (runs?.length === 0) return <Card as="section"><Note>No runs yet. Runs of a suite shared with this workspace appear here when they finish.</Note></Card>;

  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(160px,100%),1fr))] gap-3">
        <KpiTile label="Runs" value={shown.length} />
        <KpiTile label="Passed runs" value={shown.length ? `${Math.round((passed / shown.length) * 100)}%` : '–'} />
        <KpiTile label="Failed tests" value={shown.reduce((n, r) => n + r.failed, 0)} />
      </div>
      <div className={ROW}>
        <Field label="Suite" id="history-suite" className="min-w-[220px]">
          <Select value={suite} onChange={(e) => setSuite(e.target.value)}>
            <option value="">All suites</option>
            {suites.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Result" id="history-result" className="min-w-[160px]">
          <Select value={result} onChange={(e) => setResult(e.target.value as RunResultFilter)}>
            <option value="all">All results</option>
            <option value="passed">Passed</option>
            <option value="failed">Not passed</option>
          </Select>
        </Field>
      </div>
      <TableWrap label="Test run history">
        <Table className="min-w-[760px]">
          <THead>
            <Tr>
              <Th>Suite</Th>
              <Th>When</Th>
              <Th>Run by</Th>
              <Th>Result</Th>
              <Th>Time</Th>
              <Th align="right"><span className="sr-only">Report</span></Th>
            </Tr>
          </THead>
          <TBody>
            {shown.map((r) => (
              <Tr key={r.id} data-testid="run-row">
                <Th scope="row">{r.suite}</Th>
                <Td muted>{when(r.startedAt)}</Td>
                <Td muted>{r.ranBy ? names.get(r.ranBy) ?? 'Former member' : 'Unknown'}</Td>
                <Td><Pill tone={runPassed(r) ? 'success' : 'danger'}>{resultText(r)}</Pill></Td>
                <Td muted>{duration(r.durationMs)}</Td>
                <Td align="right">
                  <a className="text-[13px] text-accent-text underline underline-offset-2" href={`#/reports/${encodeURIComponent(r.id)}`} aria-label={`Report for ${r.suite}, ${when(r.startedAt)}`}>View report</a>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {runs && shown.length === 0 && <TableEmpty>No runs match these filters.</TableEmpty>}
      </TableWrap>
    </>
  );
}
