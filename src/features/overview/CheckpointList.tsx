import { CheckCircle2, Trash2, XCircle } from 'lucide-react';
import { confirmAndDelete } from '../../shared/confirm';
import { useSessionStore } from '../../store/useSessionStore';
import { CHECKPOINT_KIND_LABELS } from '../../shared/checkpointKinds';
import type { CheckpointItem } from '../../types/session';

interface CheckpointListProps {
  checkpoints: CheckpointItem[];
}

export function CheckpointList({ checkpoints }: CheckpointListProps) {
  const deleteCheckpoint = useSessionStore((state) => state.deleteCheckpoint);
  const live = useSessionStore((state) => state.session?.status === 'recording');
  if (checkpoints.length === 0) {
    return (
      <p className="m-0 text-[12.5px] text-muted">No checkpoints added yet.</p>
    );
  }

  return (
    <ul
      className="m-0 flex list-none flex-col gap-2 p-0"
      data-testid="checkpoints-list"
    >
      {checkpoints.map((cp) => (
        <li
          key={cp.id}
          className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px]"
        >
          <div className="min-w-0">
            <div className="truncate font-medium text-text">
              {CHECKPOINT_KIND_LABELS[cp.kind]}: {cp.expectedValue}
            </div>
            <div className="truncate font-mono text-[11px] text-muted">
              {cp.pageName ? `${cp.pageName} · ${cp.selector}` : cp.selector}
            </div>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              cp.status === 'pass'
                ? 'bg-success/15 text-success'
                : 'bg-danger/15 text-danger'
            }`}
          >
            {cp.status === 'pass' ? (
              <CheckCircle2 size={12} aria-hidden="true" />
            ) : (
              <XCircle size={12} aria-hidden="true" />
            )}
            <span>{cp.status === 'pass' ? 'Pass' : 'Fail'}</span>
          </span>
          <button
            type="button"
            disabled={live}
            aria-label={`Delete checkpoint ${CHECKPOINT_KIND_LABELS[cp.kind]}: ${cp.expectedValue}`}
            title={live ? 'Pause or stop recording to delete checkpoints' : 'Delete checkpoint'}
            data-testid={`checkpoint-delete-${cp.id}`}
            onClick={() => void confirmAndDelete({
              title: 'Delete this checkpoint?',
              description: 'The check and the step it created are removed.',
              details: [`${CHECKPOINT_KIND_LABELS[cp.kind]}: ${cp.expectedValue}`],
              confirmLabel: 'Delete checkpoint',
            }, () => deleteCheckpoint(cp.id), 'Checkpoint deleted')}
            className="btn-ghost inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
