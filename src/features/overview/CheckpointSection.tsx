import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { CheckpointItem } from '../../types/session';
import { CheckpointComposer } from './CheckpointComposer';
import { CheckpointList } from './CheckpointList';

/** While recording: the button that adds a checkpoint. It stays outside the folded sections, because it is used mid-recording. */
export function AddCheckpoint() {
  const [composerOpen, setComposerOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        data-testid="toggle-add-checkpoint"
        onClick={() => setComposerOpen((prev) => !prev)}
        className="theme-surface inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-4 text-[13px] font-semibold text-accent-text hover:border-accent"
      >
        <Plus size={16} aria-hidden="true" />
        <span>Add checkpoint</span>
      </button>
      {composerOpen && <CheckpointComposer onSubmitted={() => setComposerOpen(false)} />}
    </div>
  );
}

/** The inside of the Checkpoints section: the list of checkpoints added so far. */
export function CheckpointSection({ checkpoints }: { checkpoints: CheckpointItem[] }) {
  return checkpoints.length > 0 ? <CheckpointList checkpoints={checkpoints} /> : <p className="m-0 text-[12.5px] text-muted">No checkpoints added yet.</p>;
}
