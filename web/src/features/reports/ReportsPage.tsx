import { Card, Field, Note, Select } from '@bhramastra/ui';
import { useMemo } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { PageHead } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { LocalRunsSection } from '../functional-tests/LocalRunsSection';
import { RunReportView } from './RunReportView';

/** The full report of one run: the newest, or the one named in the address. */
export function ReportsPage({ workspace, runId }: ScreenProps) {
  const { reports, members, functional } = useServices();
  const runs = useLoad(() => reports.runs(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const selected = runId ?? runs.data?.[0]?.id;

  return (
    <>
      <PageHead title="Reports" lead="What each test did in a run, with the steps, errors and failure screenshots." />
      {runs.error && <Note tone="error">{runs.error}</Note>}
      {!selected && runs.data && <Card as="section"><Note>No runs yet. Run a suite under Test runs, and its report appears here.</Note></Card>}
      {!!runs.data?.length && (
        <Field label="Run" id="report-run" className="max-w-[520px]">
          <Select value={selected} onChange={(e) => window.location.assign(`#/reports/${encodeURIComponent(e.target.value)}`)}>
            {/* A linked run older than the last hundred is still shown. */}
            {selected && !runs.data.some((r) => r.id === selected) && <option value={selected}>An older run</option>}
            {runs.data.map((r) => (
              <option key={r.id} value={r.id}>{`${r.suite} · ${when(r.startedAt)} · ${r.passed}/${r.total} passed`}</option>
            ))}
          </Select>
        </Field>
      )}
      {selected && <RunReportView key={selected} workspace={workspace} runId={selected} names={names} />}
      {/* Only under `pnpm admin:dev`; a build drops it. */}
      {import.meta.env.DEV && functional && <LocalRunsSection runner={functional} />}
    </>
  );
}
