import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { fileLink, people, regressionRuns, when, type TeamRun } from '../api';
import { message, useLoad } from '../useLoad';

const OUTCOME: Record<TeamRun['outcome'], string> = { completed: 'Completed', stopped: 'Stopped', error: 'Could not run' };

/** Regression runs the team shared from the extension, newest first. Failure screenshots open through short-lived links. */
export function Runs({ workspace }: ScreenProps) {
  const runs = useLoad(() => regressionRuns(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => people(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const show = async (path: string) => {
    setNote(null);
    try {
      window.open(await fileLink(path), '_blank', 'noopener');
    } catch (err) {
      setNote(message(err));
    }
  };

  return (
    <>
      <div>
        <h1>Regression runs</h1>
        <p className="lead">Runs of shared suites, sent by the extension when they finish. Traces and videos stay on the computer that ran them.</p>
      </div>
      {note && <p className="note error" role="alert">{note}</p>}
      {runs.error && <p className="note error">{runs.error}</p>}
      {runs.data?.length === 0 && (
        <section className="card"><p className="note">No runs yet. Runs of a suite shared with this workspace appear here when they finish.</p></section>
      )}
      {runs.data?.map((run) => (
        <section key={run.id} className="card" data-testid="run-row">
          <div className="head">
            <span>
              <b>{run.suite}</b>
              <small className="muted"> · {when(run.startedAt)} · {run.ranBy ? names.get(run.ranBy) ?? 'Former member' : 'Unknown'}</small>
            </span>
            <span className={`pill ${run.failed ? 'error' : 'ok'}`}>
              {run.outcome === 'completed' ? `${run.passed} of ${run.total} passed${run.failed ? `, ${run.failed} failed` : ''}${run.flaky ? `, ${run.flaky} flaky` : ''}` : OUTCOME[run.outcome]}
            </span>
          </div>
          {run.failures.length > 0 && (
            <button type="button" className="link" aria-expanded={open === run.id} onClick={() => setOpen(open === run.id ? null : run.id)}>
              {open === run.id ? 'Hide failures' : `Show ${run.failures.length} ${run.failures.length === 1 ? 'failure' : 'failures'}`}
            </button>
          )}
          {open === run.id && run.failures.map((f, i) => (
            <div key={i} className="line-item" data-testid="run-failure">
              <span><b style={{ fontWeight: 500, fontSize: 14 }}>{f.title}</b>{f.error && <small className="muted">{f.error}</small>}</span>
              {f.screenshots.map((path, n) => (
                <button key={path} type="button" className="link" onClick={() => void show(path)}>
                  {f.screenshots.length > 1 ? `Screenshot ${n + 1}` : 'Open screenshot'}
                </button>
              ))}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
