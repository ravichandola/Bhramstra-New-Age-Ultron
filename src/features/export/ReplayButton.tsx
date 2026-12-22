import { CheckCircle2, Loader2, Play, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Button, Note } from '@bhramastra/ui';
import { cancelReplay, ReplayCancelledError, replaySession } from '../../services/replayService';
import { selectReplayFor, useReplayStore } from '../../store/useReplayStore';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

export function ReplayButton({ session, actions, checkpoints }: {
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}) {
  const [running, setRunning] = useState(false);
  const result = useReplayStore(selectReplayFor(session.id));
  const setResult = useReplayStore((state) => state.setResult);
  const [error, setError] = useState('');
  const [cancelled, setCancelled] = useState('');
  // An If condition decides which steps run; it does not check the outcome.
  const conditions = new Set(actions.filter((a) => a.decides).map((a) => a.id));
  const outcomeChecks = checkpoints.filter((c) => !conditions.has(c.id)).length;
  // The recording keeps a file's name, not the file: a panel replay uploads a stand-in with that name.
  const uploads = actions.some((a) => a.kind === 'input' && a.elementType === 'file');

  const run = async () => {
    if (running) return;
    setRunning(true);
    setResult(session.id, null);
    setError('');
    setCancelled('');
    try {
      setResult(session.id, await replaySession(session, actions, checkpoints));
    } catch (err) {
      if (err instanceof ReplayCancelledError) setCancelled(err.message);
      else setError(err instanceof Error ? err.message : 'Replay failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div data-testid="replay-section" className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        data-testid="replay-btn"
        disabled={running}
        onClick={() => void run()}
        className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-accent bg-transparent px-3 text-[13px] font-semibold text-accent-text hover:bg-accent/10 disabled:opacity-45"
      >
        {running ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
        {running ? 'Replaying…' : 'Replay in browser'}
      </button>
      {running && (
        <Button size="compact" data-testid="replay-cancel-btn" onClick={() => void cancelReplay()}>
          Cancel replay
        </Button>
      )}
      {cancelled && <p role="status" data-testid="replay-cancelled" className="m-0 text-[12px] text-muted [overflow-wrap:anywhere]">{cancelled}</p>}
      {error && <p role="alert" data-testid="replay-error" className="m-0 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
      {result && (
        <div role="status" data-testid="replay-result" className="flex min-w-0 flex-col gap-1.5 text-[12px]">
          <p className={`m-0 flex items-center gap-1.5 font-semibold ${result.passed ? 'text-success' : 'text-danger'}`}>
            {result.passed ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
            {result.passed ? 'Green' : 'Failed'} · {(result.durationMs / 1000).toFixed(1)}s
          </p>
          {result.passed && outcomeChecks === 0 && (
            <Note icon data-testid="replay-no-checks" className="text-[12px]">
              Actions ran; nothing checked the outcome. Add a checkpoint so a refused or wrong result fails.
            </Note>
          )}
          {uploads && (
            <Note icon data-testid="replay-upload-stand-in" className="text-[12px]">
              Upload steps send a stand-in file with the recorded name, not the original file.
            </Note>
          )}
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {result.steps.map((step, i) => (
              <li key={i} className="flex items-start gap-1.5 text-muted [overflow-wrap:anywhere]">
                <span aria-hidden="true" className={step.status === 'passed' ? 'text-success' : step.status === 'failed' ? 'text-danger' : ''}>
                  {step.status === 'passed' ? '✓' : step.status === 'failed' ? '✗' : '–'}
                </span>
                {step.title}
              </li>
            ))}
          </ul>
          {result.error && <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap rounded-[var(--radius-btn)] bg-bg p-2 text-[11px] text-danger">{result.error}</pre>}
        </div>
      )}
    </div>
  );
}
