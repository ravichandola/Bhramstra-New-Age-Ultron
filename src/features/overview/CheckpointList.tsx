import { CheckCircle2, XCircle } from 'lucide-react';
import type { CheckpointItem, CheckpointKind } from '../../types/session';

const KIND_LABELS: Record<CheckpointKind, string> = {
  visible: 'Visible',
  text_equals: 'Text equals',
  url_matches: 'URL matches',
};

interface CheckpointListProps {
  checkpoints: CheckpointItem[];
}

export function CheckpointList({ checkpoints }: CheckpointListProps) {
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
              {KIND_LABELS[cp.kind]}: {cp.expectedValue}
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
        </li>
      ))}
    </ul>
  );
}
