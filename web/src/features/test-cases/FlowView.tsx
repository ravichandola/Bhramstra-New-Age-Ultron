import { Badge, Button, Card, Field, Input } from '@bhramastra/ui';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { stepKind, type DraftContent } from '../../domain/testCase';
import { H3 } from '../../shared/layout';
import { moveStep } from '../../shared-kernel/testCases';
import type { StepEditing } from './stepEditing';

/** The steps as a top-to-bottom flow, with the selected one editable beside it. */
export function FlowView({ draft, selectedStep, onSelect, onChangeSteps, onChangeStep }: StepEditing & { draft: DraftContent }) {
  return (
    <div className="grid grid-cols-[minmax(260px,1fr)_minmax(280px,1fr)] items-start gap-4 max-[760px]:grid-cols-1" data-testid="case-flow">
      <Card as="section" className="flex flex-col items-center gap-2">
        <Badge tone="accent">Start</Badge>
        {draft.steps.map((s, i) => {
          const sid = s.id ?? `step-${i}`;
          const kind = stepKind(s);
          const selected = selectedStep?.id === s.id;
          return (
            <div key={sid} className="flex w-full flex-col items-center gap-2">
              <div className="h-3 w-px bg-line" aria-hidden="true" />
              <div
                role="button"
                tabIndex={0}
                data-testid={`flow-node-${i}`}
                onClick={() => onSelect(sid)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(sid);
                  }
                }}
                className={`w-full cursor-pointer rounded-[var(--radius-btn)] border p-3 text-left transition-colors ${selected ? 'border-accent bg-accent/10' : 'border-line hover:bg-text/5'} ${s.included === false ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[13px]">#{i + 1} · {s.action || 'Untitled step'}</strong>
                  <Badge tone={kind.tone}>{kind.text}</Badge>
                </div>
                {s.expected && <div className="mt-1 text-[12px] text-muted">Expected: {s.expected}</div>}
              </div>
            </div>
          );
        })}
        <div className="h-3 w-px bg-line" aria-hidden="true" />
        <Badge tone="success">End</Badge>
      </Card>

      {selectedStep && (
        <Card as="section" data-testid="flow-inspector" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className={H3}>Step {draft.steps.findIndex((s) => s.id === selectedStep.id) + 1} details</h3>
            <div className="flex gap-1">
              <Button
                size="small"
                aria-label="Move selected step up"
                disabled={draft.steps[0]?.id === selectedStep.id}
                onClick={() => {
                  const idx = draft.steps.findIndex((s) => s.id === selectedStep.id);
                  if (idx > 0 && selectedStep.id) onChangeSteps((steps) => moveStep(steps, selectedStep.id!, idx - 1));
                }}
              >
                <ArrowUp size={13} />
              </Button>
              <Button
                size="small"
                aria-label="Move selected step down"
                disabled={draft.steps[draft.steps.length - 1]?.id === selectedStep.id}
                onClick={() => {
                  const idx = draft.steps.findIndex((s) => s.id === selectedStep.id);
                  if (idx >= 0 && selectedStep.id) onChangeSteps((steps) => moveStep(steps, selectedStep.id!, idx + 1));
                }}
              >
                <ArrowDown size={13} />
              </Button>
            </div>
          </div>
          <Field label="Action" id="flow-step-action">
            <Input
              id="flow-step-action"
              data-testid="flow-step-action-input"
              value={selectedStep.action}
              onChange={(e) => selectedStep.id && onChangeStep(selectedStep.id, { action: e.target.value })}
            />
          </Field>
          <Field label="Expected result" id="flow-step-expected">
            <Input
              id="flow-step-expected"
              data-testid="flow-step-expected-input"
              value={selectedStep.expected}
              onChange={(e) => selectedStep.id && onChangeStep(selectedStep.id, { expected: e.target.value })}
            />
          </Field>
        </Card>
      )}
    </div>
  );
}
