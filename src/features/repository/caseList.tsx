import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { iconButton } from './ui';

/** Title of a suite's case list. Reordering and removing are behind one toggle, so the rows stay easy to read. */
export function CaseListHeader({ count, editing, onToggle, disabled, testId }: { count: number; editing: boolean; onToggle: () => void; disabled?: boolean; testId: string }) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-2 border-b border-line pl-3 pr-1">
      <h3 className="m-0 text-[12.5px] font-semibold text-text">Test cases ({count})</h3>
      {count > 0 && (
        <button type="button" data-testid={testId} aria-pressed={editing} disabled={disabled} onClick={onToggle} className="min-h-[44px] rounded-[var(--radius-btn)] px-3 text-[12px] font-semibold text-accent-text hover:bg-card disabled:opacity-40">
          {editing ? 'Done' : 'Reorder or remove'}
        </button>
      )}
    </div>
  );
}

export function RowActions({ title, first, last, disabled, onMove, onRemove, removeTestId }: { title: string; first: boolean; last: boolean; disabled?: boolean; onMove: (delta: -1 | 1) => void; onRemove: () => void; removeTestId: string }) {
  return (
    <div className="flex shrink-0">
      <button type="button" className={iconButton} disabled={disabled || first} aria-label={`Move ${title} up`} onClick={() => onMove(-1)}><ArrowUp size={16} aria-hidden="true" /></button>
      <button type="button" className={iconButton} disabled={disabled || last} aria-label={`Move ${title} down`} onClick={() => onMove(1)}><ArrowDown size={16} aria-hidden="true" /></button>
      <button type="button" className={`${iconButton} hover:!bg-danger/10 hover:!text-danger`} disabled={disabled} aria-label={`Remove ${title} from the suite`} data-testid={removeTestId} onClick={onRemove}><X size={16} aria-hidden="true" /></button>
    </div>
  );
}
