import { useFeedback } from '../../shared/feedback';
import { Button, Card, Note, Pill, type BadgeTone } from '@bhramastra/ui';
import { Layers, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useServices } from '../../application/services';
import { isActive, isListening, type RunRequest } from '../../domain/runRequests';
import { enabledItems, type SharedSuite } from '../../domain/suite';
import { when } from '../../domain/time';
import { Drawer } from '../../shared/drawer';
import { CARD, CARDS, H2, HEAD, LineItem, LinkButton, LoadError, Loading } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { RunSetup } from './RunSetup';

export const QUEUE_POLL_MS = 3_000;

const STATUS: Record<RunRequest['status'], { text: string; tone: BadgeTone }> = {
  queued: { text: 'Waiting', tone: 'accent' },
  running: { text: 'Running', tone: 'warning' },
  finished: { text: 'Finished', tone: 'success' },
  error: { text: 'Could not run', tone: 'danger' },
  cancelled: { text: 'Stopped', tone: 'neutral' },
};

const count = (n: number) => `${n} ${n === 1 ? 'test case' : 'test cases'}`;

/** Ask for an automation suite to run. The person's own side panel picks it up. */
export function RunSuites({ workspaceId, onRunEnded }: { workspaceId: string; onRunEnded: () => void }) {
  const { runRequests, testCases, suites: suiteRepository } = useServices();
  const suites = useLoad(() => suiteRepository.list(workspaceId), [workspaceId]);
  const cases = useLoad(() => testCases.list(workspaceId), [workspaceId]);
  const queue = useLoad(() => runRequests.queue(workspaceId), [workspaceId]);
  const titles = useMemo(() => new Map((cases.data ?? []).map((c) => [c.id, c.title])), [cases.data]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Whether the side panel is present on the run channel right now; false until it says so.
  const [live, setLive] = useState(false);
  useEffect(() => {
    setLive(false);
    return runRequests.watchRunner?.(workspaceId, setLive);
  }, [runRequests, workspaceId]);

  const { reload } = queue;
  useEffect(() => {
    const timer = setInterval(() => void reload(), QUEUE_POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  // A run that just ended has results to show in the history.
  const active = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set((queue.data?.requests ?? []).filter(isActive).map((r) => r.id));
    const ended = [...active.current].some((id) => !now.has(id));
    active.current = now;
    if (ended) onRunEnded();
  }, [queue.data, onRunEnded]);

  const { confirm, toast } = useFeedback();
  const stop = async (id: string) => {
    const yes = await confirm({ title: 'Stop this run?', text: 'Tests that have not finished are not run.', confirm: 'Stop run', kind: 'danger' });
    if (yes) await act(() => runRequests.cancel(workspaceId, id));
  };

  const act = async (action: () => Promise<void>) => {
    setNote(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const requests = queue.data?.requests ?? [];
  const waiting = new Set(requests.filter(isActive).map((r) => r.suiteId));
  const listening = !!queue.data && isListening(queue.data, live);
  const chosen = suites.data?.find((x) => x.id === open);
  const run = (suite: SharedSuite, ids: string[] | null, workers: number) => {
    setOpen(null);
    void act(async () => {
      await runRequests.request(workspaceId, suite.id, ids, workers);
      toast(`Run of "${suite.name}" requested.`);
    });
  };

  return (
    <>
      <Card as="section" aria-labelledby="run-suites-title">
        <div className={HEAD}>
          <h2 id="run-suites-title" className={H2}>Automation suites</h2>
          {queue.data && <Pill tone={listening ? 'success' : 'neutral'}>{listening ? 'Your side panel is connected' : 'Side panel not open'}</Pill>}
        </div>
        {queue.data && !listening && (
          <Note>Tests run on your computer. Open the Bhramastra side panel on this workspace and keep it open. A run waits for it up to 30 minutes.</Note>
        )}
        {note && <Note tone="error" live="assertive">{note}</Note>}
        {suites.error && <LoadError what="the suites" error={suites.error} stale={suites.stale} onRetry={() => void suites.reload()} />}
        {queue.error && <LoadError what="the run queue" error={queue.error} stale={queue.stale} onRetry={() => void queue.reload()} />}
        {!suites.data && !suites.error && <Loading>Loading suites…</Loading>}
        {suites.data?.length === 0 && <Note>No suites yet. <a className="text-accent-text underline" href="#/suites">Create one under Test suites</a>.</Note>}

        <div className={CARDS}>
          {suites.data?.map((suite) => {
            const ids = enabledItems(suite).map((i) => i.testCaseId);
            const many = ids.length > 1;
            return (
              <div key={suite.id} data-testid="suite-row" className={CARD}>
                <span className="dialog-icon"><Layers size={19} aria-hidden="true" /></span>
                <b className="mt-2 max-w-full truncate text-[14.5px]">{suite.name}</b>
                <span className="max-w-full truncate text-[12.5px] text-muted">{`${count(ids.length)}${suite.baseUrl ? ` · ${suite.baseUrl}` : ''}`}</span>
                <Button
                  size="small"
                  variant="primary"
                  className="mt-3 w-full"
                  aria-label={`Run ${suite.name}`}
                  disabled={busy || waiting.has(suite.id) || ids.length === 0}
                  // Several tests: choose which, and whether they go one by one or side by side.
                  onClick={() => (many ? setOpen(suite.id) : run(suite, null, 1))}
                >
                  <Play size={13} aria-hidden="true" />
                  {many ? 'Run…' : 'Run'}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      {chosen && (
        <Drawer title={`Run ${chosen.name}`} lead="Choose the tests and how they run" onClose={() => setOpen(null)}>
          <RunSetup suite={chosen} testCaseIds={enabledItems(chosen).map((i) => i.testCaseId)} titles={titles} disabled={busy} onRun={(only, workers) => run(chosen, only, workers)} />
        </Drawer>
      )}

      {requests.length > 0 && (
        <Card as="section" aria-labelledby="my-runs-title">
          <h2 id="my-runs-title" className={H2}>Runs you asked for</h2>
          <div className="flex flex-col">
            {requests.map((r) => (
              <div key={r.id} data-testid="run-request">
                <LineItem
                  quiet
                  title={r.testCaseIds ? `${r.suiteName}: ${r.testCaseIds.map((id) => titles.get(id) ?? id).join(', ')}` : r.suiteName}
                  detail={[
                    when(r.createdAt),
                    r.workers > 1 ? `${r.workers} in parallel` : null,
                    r.status === 'running' && r.total ? `${r.done} of ${r.total} done` : null,
                    r.message,
                  ].filter(Boolean).join(' · ')}
                >
                  <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Pill>
                  {r.status === 'finished' && r.runId && (
                    <a className="text-[13px] text-accent-text underline underline-offset-2" href={`#/reports/${encodeURIComponent(r.runId)}`}>View report</a>
                  )}
                  {isActive(r) && (
                    <LinkButton tone="danger" disabled={busy || r.cancelRequested} onClick={() => void stop(r.id)}>
                      {r.cancelRequested ? 'Stopping…' : r.status === 'queued' ? 'Cancel' : 'Stop'}
                    </LinkButton>
                  )}
                </LineItem>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}
