import { Badge, Button, cx } from '@bhramastra/ui';
import { Plus } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { manualStep, stepKind, type DraftContent, type SharedTestCaseStep } from '../../domain/testCase';
import {
  insertStep, moveToPlace, newDecisionStep, toTree,
  type BranchNode, type BranchRef, type Place, type TestCaseRecording,
} from '../../shared-kernel/testCases';
import { StepInspector } from './StepInspector';
import type { StepEditing } from './stepEditing';

const DRAG = 'application/x-bhramastra-flow-step';
const line = <div className="h-4 w-px shrink-0 bg-line" aria-hidden="true" />;

/**
 * The test as a workflow: top to bottom, an If splitting into its "yes" and "no" sides, which join again below.
 * Steps are dragged onto another step (to go before it) or onto the end of a side; the inspector does the same
 * from the keyboard.
 */
export function BranchCanvas({ draft, recording, selectedStep, onSelect, onChangeSteps, onChangeStep }: StepEditing & {
  draft: DraftContent;
  recording: TestCaseRecording | null;
}) {
  const [over, setOver] = useState<string | null>(null);
  const tree = toTree(draft.steps) as BranchNode[];
  const numberOf = new Map(draft.steps.map((s, i) => [s.id, i]));

  const add = (decision: boolean, ref: BranchRef | null) => {
    const id = `tcs-web-${crypto.randomUUID().slice(0, 8)}`;
    onChangeSteps((steps) => insertStep(steps, decision ? newDecisionStep(id) : manualStep(id, steps.length + 1), { ref }));
    onSelect(id);
  };

  /** Props of something a step can be dropped on. */
  const target = (key: string, place: Place) => ({
    'data-over': over === key || undefined,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(key);
    },
    onDragLeave: () => setOver((current) => (current === key ? null : current)),
    onDrop: (e: DragEvent) => {
      const dragged = e.dataTransfer.getData(DRAG);
      setOver(null);
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      onChangeSteps((steps) => moveToPlace(steps, dragged, place));
    },
  });

  const card = (step: SharedTestCaseStep, ref: BranchRef | null) => {
    const i = numberOf.get(step.id)!;
    const kind = stepKind(step);
    const selected = selectedStep?.id === step.id;
    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        data-testid={`flow-node-${i}`}
        aria-pressed={selected}
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData(DRAG, step.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        {...target(step.id, { ref, beforeId: step.id })}
        onClick={() => onSelect(step.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(step.id);
          }
        }}
        className={cx(
          'w-full max-w-[320px] cursor-grab rounded-[var(--radius-btn)] border bg-card p-3 text-left transition-colors data-[over]:border-accent data-[over]:border-dashed',
          step.decision && 'border-warning/60',
          selected ? 'border-accent bg-accent/10' : 'border-line hover:bg-text/5',
          step.included === false && 'opacity-50',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <strong className="text-[13px] [overflow-wrap:anywhere]">#{i + 1} · {step.action || 'Untitled step'}</strong>
          <Badge tone={kind.tone}>{kind.text}</Badge>
        </div>
        {!step.decision && step.expected && <div className="mt-1 text-[12px] text-muted [overflow-wrap:anywhere]">Expected: {step.expected}</div>}
      </div>
    );
  };

  const path = (nodes: BranchNode[], ref: BranchRef | null, name: string) => {
    const end = ref ? `${ref.decisionId}-${ref.path}` : 'main';
    return (
      <div className="flex w-full flex-col items-center">
        {nodes.map((node) => {
          const step = node.step as SharedTestCaseStep;
          const i = numberOf.get(step.id)!;
          return (
            <div key={step.id} className="flex w-full flex-col items-center">
              {line}
              {card(step, ref)}
              {step.decision && (
                <>
                  {line}
                  <div className="grid w-full grid-cols-2 items-stretch gap-3 border-t border-line">
                    {(['then', 'else'] as const).map((side) => (
                      <div key={side} data-testid={`flow-path-${i}-${side}`} className="flex min-w-[220px] flex-col items-center rounded-b-[var(--radius-btn)] border border-t-0 border-dashed border-line px-2 pb-3">
                        <Badge tone={side === 'then' ? 'success' : 'danger'}>{side === 'then' ? 'Yes' : 'No'}</Badge>
                        {path(node[side], { decisionId: step.id, path: side }, `step ${i + 1} ${side === 'then' ? 'yes' : 'no'}`)}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          );
        })}
        {line}
        <div {...target(end, { ref })} className="flex flex-wrap justify-center gap-1 rounded-[var(--radius-btn)] border border-dashed border-transparent p-1 data-[over]:border-accent">
          <Button size="small" aria-label={`Add step to ${name}`} data-testid={`flow-add-step-${end}`} onClick={() => add(false, ref)}>
            <Plus size={12} aria-hidden="true" /> Step
          </Button>
          <Button size="small" aria-label={`Add If to ${name}`} data-testid={`flow-add-if-${end}`} onClick={() => add(true, ref)}>
            <Plus size={12} aria-hidden="true" /> If / Else
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 max-[1000px]:grid-cols-1" data-testid="case-flow">
      <div className="overflow-x-auto rounded-[var(--radius-btn)] border border-line bg-bg/40 p-4">
        <div className="flex min-w-fit flex-col items-center">
          <Badge tone="accent">Start</Badge>
          {path(tree, null, 'the main path')}
          {line}
          <Badge tone="success">End</Badge>
        </div>
      </div>
      {selectedStep && (
        <StepInspector
          steps={draft.steps}
          step={selectedStep}
          recording={recording}
          onSelect={onSelect}
          onChangeSteps={onChangeSteps}
          onChangeStep={onChangeStep}
        />
      )}
    </div>
  );
}
