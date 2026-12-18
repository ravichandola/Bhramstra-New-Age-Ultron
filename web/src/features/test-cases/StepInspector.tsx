import { useFeedback } from '../../shared/feedback';
import { Button, Card, Field, Input, Note, Select } from '@bhramastra/ui';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { SharedTestCaseStep } from '../../domain/testCase';
import { H3 } from '../../shared/layout';
import {
  branchLabel, CHECKPOINT_KIND_LABELS, ELEMENT_CHECKPOINT_KINDS, conditionText, deleteStep, kindNeedsValue, moveStep, moveToPlace, withCondition,
  type CheckpointKind, type Condition, type TestCaseRecording,
} from '../../shared-kernel/testCases';
import { GestureSummary } from './GestureSummary';
import { StepWaitField } from './StepWaitField';
import { PdfCheckEditor } from './PdfCheckEditor';
import { TableCheckEditor } from './TableCheckEditor';
import type { StepEditing } from './stepEditing';

/** The selected step of the flow: its text, or for an If its condition, and which side it is on. */
export function StepInspector({ steps, step, recording, onSelect, onChangeSteps, onChangeStep }: Omit<StepEditing, 'selectedStep'> & {
  steps: SharedTestCaseStep[];
  step: SharedTestCaseStep;
  recording: TestCaseRecording | null;
}) {
  const { confirm } = useFeedback();
  const index = steps.findIndex((s) => s.id === step.id);

  const setCondition = (condition: Partial<Condition>) =>
    onChangeSteps((all) => all.map((s) => (s.id === step.id ? withCondition(s, condition) : s)));

  /** Elements the recording already knows, so a condition does not need a selector typed by hand. */
  const elements = steps
    .filter((s) => !s.decision)
    .map((s) => {
      const action = recording?.actions.find((a) => a.id === s.actionId && a.kind !== 'navigation');
      return { label: s.action, selector: s.target || action?.selector || '', frameSelector: s.frameSelector ?? action?.frameSelector };
    })
    .filter((e, i, all) => e.selector && all.findIndex((x) => x.selector === e.selector) === i);

  /** Every side this step can go to: not inside itself. */
  const inside = new Set([step.id]);
  for (const s of steps) if (s.branch && inside.has(s.branch.decisionId)) inside.add(s.id);
  const places = steps.flatMap((s, i) =>
    s.decision && !inside.has(s.id)
      ? (['then', 'else'] as const).map((path) => ({ value: `${path}:${s.id}`, label: `If step ${i + 1}: ${path === 'then' ? 'yes' : 'no'} side` }))
      : [],
  );
  const place = step.branch ? `${step.branch.path}:${step.branch.decisionId}` : 'main';

  const moveTo = (value: string) => {
    const [path, ...id] = value.split(':');
    onChangeSteps((all) => moveToPlace(all, step.id, { ref: value === 'main' ? null : { path: path as 'then' | 'else', decisionId: id.join(':') } }));
  };

  const value = step.assertion ?? '';
  return (
    <Card as="section" data-testid="flow-inspector" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className={H3}>Step {index + 1} {step.decision ? 'condition' : 'details'}</h3>
        <div className="flex gap-1">
          <Button size="small" aria-label="Move selected step up" disabled={index === 0} onClick={() => onChangeSteps((all) => moveStep(all, step.id, index - 1))}>
            <ArrowUp size={13} aria-hidden="true" />
          </Button>
          <Button size="small" aria-label="Move selected step down" disabled={index === steps.length - 1} onClick={() => onChangeSteps((all) => moveStep(all, step.id, index + 1))}>
            <ArrowDown size={13} aria-hidden="true" />
          </Button>
          <Button
            size="small"
            aria-label="Remove selected step"
            data-testid="flow-remove"
            onClick={() => void (async () => {
              const question = step.decision
                ? { title: 'Remove this If?', text: 'The steps on both sides stay and will run every time.', confirm: 'Remove If' }
                : { title: 'Remove this step?', text: 'It goes from this test case when you save.', confirm: 'Remove step' };
              if (!(await confirm({ ...question, kind: 'danger' }))) return;
              onSelect('');
              onChangeSteps((all) => deleteStep(all, step.id));
            })()}
          >
            <Trash2 size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {step.decision ? (
        <>
          <p className="m-0 rounded-[var(--radius-btn)] bg-warning/14 p-2 text-[13px] [overflow-wrap:anywhere]">
            <b>If</b> {conditionText(step)}, the <b>Yes</b> path runs. Otherwise the <b>No</b> path runs.
          </p>
          <Field label="What should be checked?" id="flow-condition">
            <Select id="flow-condition" data-testid="flow-condition" value={value} onChange={(e) => setCondition({ assertion: e.target.value as CheckpointKind, assertValue: '', ...(e.target.value === 'url_matches' ? { target: '' } : {}), ...(e.target.value === 'text_contains' ? { target: 'body', frameSelector: undefined } : {}) })}>
              {ELEMENT_CHECKPOINT_KINDS.map((k) => <option key={k} value={k}>{CHECKPOINT_KIND_LABELS[k]}</option>)}
            </Select>
          </Field>
          {step.assertion && kindNeedsValue(step.assertion) && (
            <Field label={step.assertion === 'url_matches' ? 'Address contains' : step.assertion === 'count' ? 'Number of items' : 'Text'} id="flow-condition-value" error={value && !step.assertValue ? 'Fill this in to finish the condition.' : undefined}>
              <Input id="flow-condition-value" data-testid="flow-condition-value" value={step.assertValue} onChange={(e) => setCondition({ assertValue: e.target.value })} />
            </Field>
          )}
          {step.assertion !== 'url_matches' && (
            <>
              {elements.length > 0 && (
                <Field label="Pick a recorded element" id="flow-condition-element">
                  <Select
                    id="flow-condition-element"
                    data-testid="flow-condition-element"
                    value={elements.some((e) => e.selector === step.target) ? step.target : ''}
                    onChange={(e) => {
                      const picked = elements.find((x) => x.selector === e.target.value);
                      if (picked) setCondition({ target: picked.selector, frameSelector: picked.frameSelector });
                    }}
                  >
                    <option value="">Choose…</option>
                    {elements.map((e) => <option key={e.selector} value={e.selector}>{e.label}</option>)}
                  </Select>
                </Field>
              )}
              <details open={elements.length === 0}>
                <summary className="cursor-pointer text-[12.5px] text-muted">Advanced: choose element by CSS selector</summary>
                <div className="mt-2">
              <Field label="CSS selector (body = anywhere on the page)" id="flow-condition-target">
                <Input id="flow-condition-target" data-testid="flow-condition-target" value={step.target} onChange={(e) => setCondition({ target: e.target.value, frameSelector: undefined })} />
              </Field>
                </div>
              </details>
            </>
          )}
          <Note>The test waits up to 5 seconds for the condition. If it does not hold, the no side runs; the test does not fail.</Note>
        </>
      ) : (
        <>
          {step.blockId && !step.blockId.startsWith('lib-') ? (
            <Note>{step.action}. Its actions and checks come from the flow: to change them, change the flow in the extension.</Note>
          ) : (
            <>
            <Field label="Action" id="flow-step-action">
              <Input id="flow-step-action" data-testid="flow-step-action-input" value={step.action} onChange={(e) => onChangeStep(step.id, { action: e.target.value })} />
            </Field>
            <Field label="Expected result" id="flow-step-expected">
              <Input id="flow-step-expected" data-testid="flow-step-expected-input" value={step.expected} onChange={(e) => onChangeStep(step.id, { expected: e.target.value })} />
            </Field>
            {step.assertion === 'table' && <TableCheckEditor step={step} index={index} onChangeStep={onChangeStep} />}
            {step.assertion === 'pdf' && <PdfCheckEditor step={step} index={index} onChangeStep={onChangeStep} />}
            <GestureSummary gesture={recording?.actions.find((a) => a.id === step.actionId)?.gesture} />
            {!step.actionId && !step.blockId && <Note>This step has no recorded action, so automation does not perform it.</Note>}
              {(step.actionId || step.blockId) && <p className="m-0 text-[12px] text-muted">The words do not change what is clicked or typed. For that, record the step again.</p>}
            </>
          )}
        </>
      )}

      <StepWaitField id="flow-step-wait" testId="flow-step-wait" value={step} onChange={(wait) => onChangeStep(step.id, wait)} />

      {(places.length > 0 || step.branch) && (
        <Field label="Where it runs" id="flow-place">
          <Select id="flow-place" data-testid="flow-place" value={place} onChange={(e) => moveTo(e.target.value)}>
            <option value="main">Every time (main path)</option>
            {places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </Field>
      )}
      {step.branch && <p className="m-0 text-[12px] text-muted">{branchLabel(steps, step)}</p>}
    </Card>
  );
}
