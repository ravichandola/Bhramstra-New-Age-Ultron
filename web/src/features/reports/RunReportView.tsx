import { Button, Card, KpiTile, Note, Pill, type BadgeTone } from '@bhramastra/ui';
import { useState } from 'react';
import { useServices } from '../../application/services';
import { duration, type RegressionResult, type RunReport } from '../../domain/reports';
import { when } from '../../domain/time';
import { isAdmin, type Workspace } from '../../domain/workspace';
import { IssuePanel, runIssuePayload } from '../../shared-kernel/issues';
import { stepResultText } from '../../shared-kernel/runReports';
import { H2, HEAD, LinkButton, LoadError, Loading, Tabs } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { downloadReport } from './download';
import { RunDocument } from './RunDocument';

const VIEWS = [{ id: 'report', label: 'Report' }, { id: 'tests', label: 'Test details' }] as const;

const STATUS: Record<RegressionResult['status'], { text: string; tone: BadgeTone }> = {
  passed: { text: 'Passed', tone: 'success' },
  failed: { text: 'Failed', tone: 'danger' },
  flaky: { text: 'Flaky', tone: 'warning' },
  skipped: { text: 'Skipped', tone: 'neutral' },
};
/** Failures first: they are what a report is opened for. */
const ORDER: Record<RegressionResult['status'], number> = { failed: 0, flaky: 1, skipped: 2, passed: 3 };

function verdict({ run }: RunReport): string {
  const s = run.summary;
  if (run.outcome === 'error') return 'The run could not finish';
  if (run.outcome === 'stopped') return 'The run was stopped';
  if (s.failed) return `${s.failed} of ${s.total} tests failed`;
  if (s.flaky) return `All tests passed, ${s.flaky} only on a retry`;
  return `All ${s.total} tests passed`;
}

export function RunReportView({ workspace, runId, names }: { workspace: Workspace; runId: string; names: ReadonlyMap<string, string> }) {
  const { reports, issues } = useServices();
  const report = useLoad(async () => ({ found: await reports.runReport(workspace.id, runId) }), [workspace.id, runId]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('report');

  if (report.error && !report.data) return <LoadError what="the report" error={report.error} onRetry={() => void report.reload()} />;
  if (!report.data) return <Loading>Loading the report…</Loading>;
  const data = report.data.found;
  if (!data) return <Card as="section"><Note>This run is not here any more. It may have been removed by the retention rules.</Note></Card>;

  const { run, suiteName } = data;
  const s = run.summary;

  const act = async (work: () => Promise<unknown>) => {
    setNote(null);
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(false);
    }
  };
  const show = (path: string) => act(async () => window.open(await reports.fileLink(path), '_blank', 'noopener'));

  return (
    <>
      <Card as="section" aria-labelledby="report-title">
        <div className={HEAD}>
          <div>
            <h2 id="report-title" className={H2}>{suiteName}: {verdict(data)}</h2>
            <p className="m-0 mt-1 text-[13px] text-muted">
              {[when(new Date(run.startedAt).toISOString()), data.ranBy ? `by ${names.get(data.ranBy) ?? 'a former member'}` : null, run.baseUrl || null].filter(Boolean).join(' · ')}
            </p>
          </div>
          <Button disabled={busy} onClick={() => void act(() => downloadReport(data, reports))}>Download report</Button>
        </div>
        {run.errorMessage && <Note tone="error">{run.errorMessage}</Note>}
        {note && <Note tone="error" live="assertive">{note}</Note>}
      </Card>

      <Tabs name="report" label="Report views" tabs={VIEWS} current={view} onPick={setView} />
      {view === 'report' ? (
        <div role="tabpanel" id="report-panel-report" aria-labelledby="report-tab-report">
          <RunDocument data={data} />
        </div>
      ) : (
        <div role="tabpanel" id="report-panel-tests" aria-labelledby="report-tab-tests" className="stagger flex flex-col gap-5">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(130px,100%),1fr))] gap-3">
            <KpiTile label="Tests" value={s.total} />
            <KpiTile label="Passed" value={s.passed} />
            <KpiTile label="Failed" value={s.failed} />
            <KpiTile label="Flaky" value={s.flaky} />
            <KpiTile label="Skipped" value={s.skipped} />
            <KpiTile label="Duration" value={duration(run.durationMs)} />
          </div>

          {[...run.results].sort((a, b) => ORDER[a.status] - ORDER[b.status]).map((result) => {
            const shots = result.artifacts.filter((a) => a.kind === 'screenshot' && a.remotePath).map((a) => a.remotePath!);
            const failed = result.status === 'failed' || result.status === 'flaky';
            return (
              <Card as="section" key={result.testCaseId} data-testid="report-test">
                <div className={HEAD}>
                  <span>
                    <b className="font-semibold">{result.title}</b>
                    <small className="text-[12.5px] text-muted">
                      {' '}· {duration(result.durationMs)}{result.attempts > 1 ? ` · ${result.attempts} attempts` : ''}
                    </small>
                  </span>
                  <Pill tone={STATUS[result.status].tone}>{STATUS[result.status].text}</Pill>
                </div>
                {result.failedStep && <p className="m-0 text-[13.5px]"><b className="font-semibold">Failed step:</b> {result.failedStep}</p>}
                {result.error && <pre className="m-0 overflow-auto whitespace-pre-wrap rounded-lg border border-line p-3 text-[12px]">{result.error}</pre>}
                {shots.length > 0 && (
                  <div className="flex gap-3">
                    {shots.map((path, n) => (
                      <LinkButton key={path} onClick={() => void show(path)}>{shots.length > 1 ? `Screenshot ${n + 1}` : 'Open screenshot'}</LinkButton>
                    ))}
                  </div>
                )}
                {!!result.steps?.length && (
                  <details open={failed}>
                    <summary className="cursor-pointer text-[13px] font-semibold">{`Steps (${result.steps.length})`}</summary>
                    <ol className="m-0 flex list-none flex-col p-0">
                      {result.steps.map((step, i) => (
                        <li key={i} className="flex flex-wrap items-baseline gap-2 border-t border-line/70 py-2 text-[13px]">
                          <span className="w-6 text-muted">{i + 1}</span>
                          <span className="min-w-0 flex-[1_1_260px]">
                            {step.action ?? step.title}
                            {(step.data || step.expected || step.verify) && (
                              <small className="block text-muted">
                                {[step.data && `Data: ${step.data}`, step.verify && `Checks: ${step.verify}`, step.expected && `Expected: ${step.expected}`].filter(Boolean).join(' · ')}
                              </small>
                            )}
                          </span>
                          <Pill tone={step.status === 'failed' ? 'danger' : step.status === 'passed' ? 'success' : 'neutral'}>{stepResultText(step)}</Pill>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {result.status === 'failed' && (
                  <IssuePanel
                    tracker={issues}
                    workspaceId={workspace.id}
                    source="regression_run"
                    failure={{ kind: 'testCase', testCaseId: result.testCaseId, failedStep: result.failedStep ?? '', error: result.error ?? '' }}
                    report={runIssuePayload({ title: result.title, failedStep: result.failedStep, error: result.error, steps: result.steps ?? [] })}
                    screenshotPath={shots[0] ?? null}
                    screenshotUrl={(path) => reports.fileLink(path)}
                    isAdmin={isAdmin(workspace.role)}
                    offline={!navigator.onLine}
                    onConnect={() => window.location.assign('#/connectors')}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
