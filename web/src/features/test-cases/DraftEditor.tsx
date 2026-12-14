import { Button } from '@bhramastra/ui';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { manualStep, type DraftContent } from '../../domain/testCase';
import { renumber, type ReusableBlock } from '../../shared-kernel/testCases';
import { DraftDetailsForm } from './DraftDetailsForm';
import { FlowView } from './FlowView';
import type { StepEditing } from './stepEditing';
import { StepList } from './StepList';

type ViewMode = 'steps' | 'flow';

/** The draft of one test case: its details, then its steps as a list or a flow. */
export function DraftEditor({ draft, blocks, onChange, ...editing }: StepEditing & {
  draft: DraftContent;
  blocks: ReusableBlock[];
  onChange: (patch: Partial<DraftContent>) => void;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>('steps');

  const onAddStep = () => {
    const newId = `tcs-web-${crypto.randomUUID().slice(0, 8)}`;
    editing.onChangeSteps((steps) => renumber([...steps, manualStep(newId, steps.length + 1)]));
    editing.onSelect(newId);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="case-draft-editor">
      <DraftDetailsForm draft={draft} onChange={onChange} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Editor view" className="inline-flex gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'steps'}
            data-testid="view-tab-steps"
            onClick={() => setViewMode('steps')}
            className={`rounded-[calc(var(--radius-btn)-2px)] px-3 py-1.5 text-[13px] font-semibold ${viewMode === 'steps' ? 'bg-accent/15 text-accent-text' : 'text-muted hover:text-text'}`}
          >
            Steps
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'flow'}
            data-testid="view-tab-flow"
            onClick={() => setViewMode('flow')}
            className={`rounded-[calc(var(--radius-btn)-2px)] px-3 py-1.5 text-[13px] font-semibold ${viewMode === 'flow' ? 'bg-accent/15 text-accent-text' : 'text-muted hover:text-text'}`}
          >
            Flow
          </button>
        </div>
        <Button size="small" data-testid="draft-add-step-btn" onClick={onAddStep}>
          <Plus size={14} aria-hidden="true" /> Add step
        </Button>
      </div>

      {viewMode === 'steps'
        ? <StepList draft={draft} blocks={blocks} {...editing} />
        : <FlowView draft={draft} {...editing} />}
    </div>
  );
}
