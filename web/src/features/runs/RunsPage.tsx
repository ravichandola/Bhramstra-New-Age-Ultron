import { Card, Note, Pill } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import type { TeamRun } from '../../domain/reports';
import { isAdmin } from '../../domain/workspace';
import { IssuePanel, runIssuePayload } from '../../shared-kernel/issues';
import { when } from '../../domain/time';
import { HEAD, LineItem, LinkButton, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const OUTCOME: Record<TeamRun['outcome'], string> = { completed: 'Completed', stopped: 'Stopped', error: 'Could not run' };

/** Regression runs the team shared from the extension, newest first. Failure screenshots open through short-lived links. */
export function RunsPage({ workspace }: ScreenProps) {
  const { reports, members, issues } = useServices();
  const runs = useLoad(() => reports.runs(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const show = async (path: string) => {
    setNote(null);
    try {
      window.open(await reports.fileLink(path), '_blank', 'noopener');
    } catch (err) {
      setNote(message(err));
    }
  };

  return (
    <>
      <PageHead
        title="Regression runs"
        lead="Runs of shared suites, sent by the extension when they finish. Traces and videos stay on the computer that ran them."
      />
      {note && <Note tone="error" live="assertive">{note}</Note>}
      {runs.error && <Note tone="error">{runs.error}</Note>}
      {runs.data?.length === 0 && (
        <Card as="section"><Note>No runs yet. Runs of a suite shared with this workspace appear here when they finish.</Note></Card>
      )}
      {runs.data?.map((run) => (
        <Card as="section" key={run.id} data-testid="run-row">
          <div className={HEAD}>
            <span>
              <b className="font-semibold">{run.suite}</b>
              <small className="text-[12.5px] text-muted"> · {when(run.startedAt)} · {run.ranBy ? names.get(run.ranBy) ?? 'Former member' : 'Unknown'}</small>
            </span>
            <Pill tone={run.failed ? 'danger' : 'success'}>
              {run.outcome === 'completed' ? `${run.passed} of ${run.total} passed${run.failed ? `, ${run.failed} failed` : ''}${run.flaky ? `, ${run.flaky} flaky` : ''}` : OUTCOME[run.outcome]}
            </Pill>
          </div>
          {run.failures.length > 0 && (
            <LinkButton className="self-start" aria-expanded={open === run.id} onClick={() => setOpen(open === run.id ? null : run.id)}>
              {open === run.id ? 'Hide failures' : `Show ${run.failures.length} ${run.failures.length === 1 ? 'failure' : 'failures'}`}
            </LinkButton>
          )}
          {open === run.id && run.failures.map((f, i) => (
            <div key={i} className="flex flex-col gap-1">
              <LineItem data-testid="run-failure" quiet title={f.title} detail={f.error || undefined}>
                {f.screenshots.map((path, n) => (
                  <LinkButton key={path} onClick={() => void show(path)}>
                    {f.screenshots.length > 1 ? `Screenshot ${n + 1}` : 'Open screenshot'}
                  </LinkButton>
                ))}
              </LineItem>
              <IssuePanel
                tracker={issues}
                workspaceId={workspace.id}
                source="regression_run"
                failure={{ kind: 'testCase', testCaseId: f.testCaseId, failedStep: f.failedStep ?? '', error: f.error ?? '' }}
                report={runIssuePayload({ title: f.title, failedStep: f.failedStep ?? undefined, error: f.error ?? undefined, steps: f.steps })}
                screenshotPath={f.screenshots[0] ?? null}
                screenshotUrl={(path) => reports.fileLink(path)}
                isAdmin={isAdmin(workspace.role)}
                offline={!navigator.onLine}
                onConnect={() => window.location.assign('#/connectors')}
              />
            </div>
          ))}
        </Card>
      ))}
    </>
  );
}
