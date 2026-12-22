import { Button, Note, Pill, Select } from '@bhramastra/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiRunRepository } from '../../application/ports';
import { useServices } from '../../application/services';
import {
  isFinished, mergeEvents, outcomeText, progressOf, verdictText,
  type ApiRun, type ApiRunComparison, type ApiRunDetail, type ApiRunEvent, type ApiRunRunner, type ApiRunVerdict,
} from '../../domain/apiRuns';
import type { OpenedApiSuite } from '../../domain/apiSuites';
import { useFeedback } from '../../shared/feedback';
import { H3, LoadError, Loading } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const POLL_MS = 1500;
const tone = (verdict: ApiRunVerdict | null) =>
  verdict === 'passed' ? 'success' : verdict === 'failed' ? 'danger' : verdict === 'needs_attention' ? 'warning' : 'neutral';

/** Run button, the runs of this suite and one run in detail. Progress is read with `after_seq`, so a reload resumes. */
export function ApiRunsPanel({ workspaceId, suite }: { workspaceId: string; suite: OpenedApiSuite }) {
  const repository = useServices().apiRuns;
  if (!repository) return null;
  return <Panel repository={repository} workspaceId={workspaceId} suite={suite} />;
}

function Panel({ repository, workspaceId, suite }: { repository: ApiRunRepository; workspaceId: string; suite: OpenedApiSuite }) {
  const { toast } = useFeedback();
  const [runner, setRunner] = useState<ApiRunRunner>('cloud');
  const [viewing, setViewing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // One key per click of Run: a double click sends the same key, so the database makes one run.
  const key = useRef<string | null>(null);
  const inFlight = useRef(false);
  const runs = useLoad<ApiRun[]>(() => repository.list(workspaceId, suite.id), [workspaceId, suite.id]);

  const approved = suite.approvedRevision === suite.revision;
  const canRun = suite.definition !== null && suite.definition.steps.length > 0 && approved && suite.missingSteps.length === 0;

  const start = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    key.current ??= crypto.randomUUID();
    setStarting(true);
    setNote(null);
    try {
      const run = await repository.start(workspaceId, { suiteId: suite.id, revision: suite.revision, runner, idempotencyKey: key.current });
      key.current = null;
      setViewing(run.id);
      void runs.reload();
    } catch (err) {
      setNote(message(err));
    } finally {
      inFlight.current = false;
      setStarting(false);
    }
  };

  return (
    <section aria-labelledby="suite-runs-title" className="flex flex-col gap-3">
      <h3 id="suite-runs-title" className={H3}>Runs</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Where to run" value={runner} onChange={(e) => setRunner(e.target.value as ApiRunRunner)}>
          <option value="cloud">In the cloud</option>
          <option value="local" disabled>On this computer (needs the extension update)</option>
        </Select>
        <Button variant="primary" disabled={!canRun || starting} onClick={() => void start()}>{starting ? 'Starting…' : `Run revision ${suite.revision}`}</Button>
        {!approved && <span className="text-[12px] text-muted">Only an approved revision runs in the cloud.</span>}
      </div>
      {note && <Note tone="error" live="assertive">{note}</Note>}
      {runs.error && <LoadError what="the runs" error={runs.error} stale={runs.stale} onRetry={() => void runs.reload()} />}
      {!runs.data && !runs.error && <Loading>Loading runs…</Loading>}
      {runs.data?.length === 0 && <p className="m-0 text-[13px] text-muted">No runs yet.</p>}
      <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Runs of this suite">
        {runs.data?.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 text-[13px]">
            <Pill tone={tone(r.verdict)}>{verdictText(r)}</Pill>
            <span className="text-muted">Revision {r.suiteRevision} · {r.trigger === 'schedule' ? 'Scheduled' : r.createdByName ?? 'Someone'} · {r.createdAt}</span>
            <Button size="small" onClick={() => setViewing(r.id)}>Open run</Button>
          </li>
        ))}
      </ul>
      {viewing && (
        <RunView key={viewing} repository={repository} workspaceId={workspaceId} runId={viewing} onChanged={() => void runs.reload()}
          onCancelled={() => toast('Cancel requested.')} />
      )}
    </section>
  );
}

function RunView({ repository, workspaceId, runId, onChanged, onCancelled }: {
  repository: ApiRunRepository; workspaceId: string; runId: string; onChanged: () => void; onCancelled: () => void;
}) {
  const [run, setRun] = useState<ApiRun | null>(null);
  const [events, setEvents] = useState<ApiRunEvent[]>([]);
  const [detail, setDetail] = useState<ApiRunDetail | null>(null);
  const [comparison, setComparison] = useState<ApiRunComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const after = useRef(0);
  // Callers pass fresh functions each render; the polling effect must not restart for that.
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const finish = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([repository.open(workspaceId, runId), repository.compare(workspaceId, runId)]);
      setDetail(d);
      setComparison(c);
      changed.current();
    } catch (err) {
      setError(message(err));
    }
  }, [repository, workspaceId, runId]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const out = await repository.eventsAfter(workspaceId, runId, after.current);
        if (stopped) return;
        const last = out.events.at(-1);
        if (last) after.current = last.seq;
        setEvents((shown) => mergeEvents(shown, out.events));
        setRun(out.run);
        setError(null);
        if (isFinished(out.run) && after.current >= out.run.lastEventSeq) return void finish();
        // More events than one page: ask again at once instead of waiting.
        timer = setTimeout(() => void tick(), out.events.length >= 200 ? 0 : POLL_MS);
      } catch (err) {
        if (stopped) return;
        setError(message(err));
        timer = setTimeout(() => void tick(), POLL_MS * 3);
      }
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [repository, workspaceId, runId, finish]);

  const cancel = async () => {
    try {
      setRun(await repository.cancel(workspaceId, runId));
      onCancelled();
    } catch (err) {
      setError(message(err));
    }
  };

  if (!run) return error ? <Note tone="error" live="assertive">{error}</Note> : <Loading>Loading run…</Loading>;
  const progress = progressOf(events);
  const running = !isFinished(run);

  return (
    <div className="flex flex-col gap-3 rounded border border-line bg-card p-3" aria-label="Run details">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={tone(run.verdict)}>{verdictText(run)}</Pill>
        <span className="text-[13px] text-muted" role="status">
          {running
            ? `${progress.stepsFinished} ${progress.stepsFinished === 1 ? 'step' : 'steps'} done${progress.current ? `, now on ${progress.current}${progress.sentCurrent ? ' (request sent)' : ''}` : ''}`
            : `${progress.stepsFinished} ${progress.stepsFinished === 1 ? 'step' : 'steps'} ran`}
        </span>
        {running && !run.cancelRequested && <Button size="small" onClick={() => void cancel()}>Cancel run</Button>}
        {running && run.cancelRequested && <Pill tone="warning">Cancelling…</Pill>}
      </div>
      {error && <Note tone="error" live="assertive">{error}</Note>}
      {run.verdict === 'needs_attention' && (
        <Note tone="info">A request that changes data lost its connection after it was sent. It was not sent again. Check the system before you run it once more.</Note>
      )}
      {detail && (
        <>
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">Steps of this run</caption>
            <thead><tr><th scope="col">Row</th><th scope="col">Step</th><th scope="col">What happened</th><th scope="col">Status</th><th scope="col">Time</th><th scope="col">Checks</th></tr></thead>
            <tbody>
              {detail.steps.map((s) => {
                const checks = detail.assertions.filter((a) => a.rowIndex === s.rowIndex && a.step === s.step && a.attempt === s.attempt);
                return (
                  <tr key={`${s.rowIndex}-${s.step}-${s.attempt}`}>
                    <td>{s.rowIndex + 1}</td>
                    <td>{s.step}{s.attempt > 1 ? ` (try ${s.attempt})` : ''}</td>
                    <td>{outcomeText[s.outcome]}</td>
                    <td>{s.status ?? ''}</td>
                    <td>{s.durationMs === null ? '' : `${s.durationMs} ms`}</td>
                    <td>
                      {checks.length === 0 ? '' : (
                        <ul className="m-0 list-none p-0">
                          {checks.map((a) => <li key={a.index}>{a.verdict === 'passed' ? 'Passed' : a.verdict === 'failed' ? 'Failed' : 'Not checked'}{a.actual ? `: ${a.actual}` : ''}</li>)}
                        </ul>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h4 className={H3}>Compared with the last passing run</h4>
          {comparison?.baseline === null && <p className="m-0 text-[13px] text-muted">No earlier passing run of this revision and environment to compare with.</p>}
          {comparison?.baseline && comparison.differences.length === 0 && <p className="m-0 text-[13px] text-muted">Nothing differs from the last passing run.</p>}
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {comparison?.differences.map((d) => (
              <li key={`${d.rowIndex}-${d.step}`} className="text-[13px]">
                <b>{d.step}</b> (row {d.rowIndex + 1}): status {d.status[0] ?? 'none'} to {d.status[1] ?? 'none'}, {d.outcome[0] ?? 'missing'} to {d.outcome[1] ?? 'missing'}
                {d.bodyHash[0] !== d.bodyHash[1] ? ', the response body changed' : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
