import { Button, Card, Note, Pill } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { passRate, type SharedApiSuite } from '../../domain/apiSuites';
import { isActive, isListening, type RunRequest } from '../../domain/runRequests';
import { when } from '../../domain/time';
import { isAdmin } from '../../domain/workspace';
import { useFeedback } from '../../shared/feedback';
import { H2, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { secretEnv, secretKeys, workflowYaml } from '../../shared-kernel/features';

const POLL_MS = 3_000;

const fileName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'suite';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** One bar per run, oldest on the left; the height is the share that passed. */
function Trend({ entry }: { entry: SharedApiSuite }) {
  const runs = [...entry.runs].reverse();
  return (
    <div className="flex h-10 items-end gap-1" role="img" aria-label={`Pass rate of the last ${runs.length} runs: ${runs.map((r) => `${passRate(r) ?? 0}%`).join(', ')}`}>
      {runs.map((r) => (
        <span key={r.id} title={`${when(r.at)}: ${r.passed} passed, ${r.failed} failed`} className={`w-2.5 rounded-sm ${r.failed ? 'bg-danger' : 'bg-success'}`} style={{ height: `${Math.max(10, passRate(r) ?? 0)}%` }} />
      ))}
    </div>
  );
}

const STATUS: Record<RunRequest['status'], string> = { queued: 'Waiting for your side panel', running: 'Running', finished: 'Finished', error: 'Could not run', cancelled: 'Stopped' };

interface RunControls {
  /** The newest run of this suite that you asked for. */
  request?: RunRequest;
  onRun(allowWrites: boolean): void;
  onStop(id: string): void;
}

function RunHere({ name, controls }: { name: string; controls: RunControls }) {
  const [writes, setWrites] = useState(false);
  const { request } = controls;
  const active = !!request && isActive(request);
  return (
    <div className="mt-3 flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={writes} onChange={(e) => setWrites(e.target.checked)} />
        Also send requests that change data (test environments only)
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" aria-label={`Run ${name}`} disabled={active} onClick={() => controls.onRun(writes)}>Run on my computer</Button>
        {active && <Button onClick={() => controls.onStop(request.id)}>Stop</Button>}
        {request && (
          <span role="status" data-testid="api-run-status" className="text-[13px] text-muted">
            {[STATUS[request.status], request.status === 'running' && request.total ? `${request.done} of ${request.total}` : null, request.message].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
    </div>
  );
}

function SuiteCard({ entry, controls, onRemove }: { entry: SharedApiSuite; controls: RunControls; onRemove?: () => void }) {
  const last = entry.runs[0];
  const secrets = secretKeys(entry.suite);
  const base = fileName(entry.name);
  return (
    <Card as="section" aria-label={entry.name} data-testid="api-suite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={H2}>{entry.name}</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">{entry.suite.items.length} cases · shared by {entry.updatedBy} · {when(entry.updatedAt)}</p>
        </div>
        {entry.runs.length > 0 && <Trend entry={entry} />}
      </div>
      {!last && <p className="m-0 mt-3 text-[13px] text-muted">No run yet. Runs of this suite appear here.</p>}
      {last && (
        <>
          <p className="m-0 mt-3 flex flex-wrap items-center gap-2 text-[13px]">
            <Pill>{last.passed} passed</Pill><Pill>{last.failed} failed</Pill><Pill>{last.review} to review</Pill><Pill>{last.skipped} skipped</Pill>
            <span className="text-muted">{when(last.at)} by {last.by}</span>
          </p>
          {last.failures.length > 0 && (
            <ul className="m-0 mt-2 pl-4 text-[12.5px] text-danger">
              {last.failures.slice(0, 10).map((title, i) => <li key={i}>{title}</li>)}
              {last.failures.length > 10 && <li>and {last.failures.length - 10} more</li>}
            </ul>
          )}
        </>
      )}
      <RunHere name={entry.name} controls={controls} />
      <details className="mt-3 text-[13px]">
        <summary className="cursor-pointer font-semibold text-accent-text">Run it in CI</summary>
        <p className="m-0 my-2 text-muted">
          Put both files in your repository (the suite in a <code>bhramastra/</code> folder, the workflow in <code>.github/workflows/</code>).
          {secrets.length > 0 && <> Add these repository secrets: {secrets.map(secretEnv).join(', ')}.</>}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download(`${base}.suite.json`, JSON.stringify(entry.suite, null, 2))}>Download suite</Button>
          <Button onClick={() => download(`${base}.yml`, workflowYaml(entry.suite, `${base}.suite.json`))}>Download workflow</Button>
        </div>
      </details>
      {onRemove && <div className="mt-3"><Button variant="danger" onClick={onRemove}>Remove from workspace</Button></div>}
    </Card>
  );
}

/** API suites the team shared from the extension, with their runs. Suites are run by the extension or CI. */
export function ApiSuitesPage({ workspace }: ScreenProps) {
  const { apiSuites, runRequests } = useServices();
  const { confirm, toast } = useFeedback();
  const list = useLoad(() => apiSuites.list(workspace.id), [workspace.id]);
  const queue = useLoad(() => runRequests.queue(workspace.id), [workspace.id]);
  const requests = (queue.data?.requests ?? []).filter((r) => r.kind === 'api');
  const listening = !!queue.data && isListening(queue.data);

  const { reload } = queue;
  useEffect(() => {
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  // A run that just ended has a new entry in the history.
  const running = requests.filter(isActive).length;
  const { reload: reloadSuites } = list;
  useEffect(() => {
    if (running === 0) void reloadSuites();
  }, [running, reloadSuites]);

  const act = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (err) {
      toast(message(err), 'error');
    }
    await reload();
  };
  const run = async (entry: SharedApiSuite, writes: boolean) => {
    if (writes && !(await confirm({ title: 'Send requests that change data?', text: `${entry.name} will create, update and delete records at its base URL.`, confirm: 'Yes, run', kind: 'danger' }))) return;
    await act(() => runRequests.requestApi(workspace.id, entry.id, writes));
  };

  const remove = async (entry: SharedApiSuite) => {
    if (!(await confirm({ title: `Remove ${entry.name}?`, text: 'The shared suite and its run history are deleted. Copies on people’s computers stay.', confirm: 'Yes, remove', kind: 'danger' }))) return;
    try {
      await apiSuites.remove(workspace.id, entry.id);
      await list.reload();
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  return (
    <>
      <PageHead title="API suites" lead={`Automated API suites shared with ${workspace.name}.`} />
      {list.error && <Note tone="error" live="assertive">{list.error}</Note>}
      {!list.error && !list.data && <p className="m-0 text-muted">Loading suites…</p>}
      {list.data?.length === 0 && (
        <Card as="section"><Note>No shared suites yet. In the extension, open Repository → API suites, open a suite and share it with the team.</Note></Card>
      )}
      {!!list.data?.length && (
        <Note>
          Runs happen in your own side panel, with your copy of the suite and the sign-in you typed there.{' '}
          {listening ? 'Your side panel is connected.' : 'Your side panel is not open: a run waits for it up to 30 minutes.'}
        </Note>
      )}
      {list.data?.map((entry) => {
        const request = requests.find((r) => r.suiteId === entry.id);
        const controls: RunControls = {
          ...(request ? { request } : {}),
          onRun: (writes) => void run(entry, writes),
          onStop: (id) => void act(() => runRequests.cancel(workspace.id, id)),
        };
        return <SuiteCard key={entry.id} entry={entry} controls={controls} {...(isAdmin(workspace.role) ? { onRemove: () => void remove(entry) } : {})} />;
      })}
    </>
  );
}
