import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, Plus } from 'lucide-react';
import { useState } from 'react';
import type { CheckpointItem } from '../../types/session';
import { CheckpointComposer } from './CheckpointComposer';
import { CheckpointList } from './CheckpointList';

interface CheckpointSectionProps {
  checkpoints: CheckpointItem[];
  isRecordingMode: boolean;
}

export function CheckpointSection({
  checkpoints,
  isRecordingMode,
}: CheckpointSectionProps) {
  const [open, setOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  if (isRecordingMode) {
    return (
      <section className="flex flex-col gap-3" aria-label="Checkpoints">
        <button
          type="button"
          data-testid="toggle-add-checkpoint"
          onClick={() => setComposerOpen((prev) => !prev)}
          className="theme-surface inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-4 text-[13px] font-semibold text-accent-text hover:border-accent"
        >
          <Plus size={16} aria-hidden="true" />
          <span>Add checkpoint</span>
        </button>

        {composerOpen && (
          <CheckpointComposer
            onSubmitted={() => {
              setComposerOpen(false);
              setOpen(true);
            }}
          />
        )}

        {checkpoints.length > 0 && (
          <div className="theme-surface rounded-[var(--radius-card)] border border-line bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-text">
                Checkpoints
              </span>
              <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[11.5px] text-muted">
                {checkpoints.length}
              </span>
            </div>
            <CheckpointList checkpoints={checkpoints} />
          </div>
        )}
      </section>
    );
  }

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="theme-surface rounded-[var(--radius-card)] border border-line bg-card"
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          data-testid="checkpoints-collapsible"
          className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-[13.5px] font-semibold text-text"
        >
          <span>Checkpoints</span>
          <span className="flex items-center gap-2">
            <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[12px] font-medium text-muted">
              {checkpoints.length}
            </span>
            <ChevronDown
              size={16}
              aria-hidden="true"
              className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
      </Collapsible.Trigger>
      <Collapsible.Content className="border-t border-line px-4 py-3">
        <CheckpointList checkpoints={checkpoints} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
