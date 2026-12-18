import { useFeedback } from '../../shared/feedback';
import { Badge, Button, Card, Field, Input, Note, Select } from '@bhramastra/ui';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, FileText, Table2, Trash2 } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { stepKind, type DraftContent } from '../../domain/testCase';
import { newPdfCheckStep } from '../../domain/pdfChecks';
import { newTableCheckStep, tablesFromRecording } from '../../domain/tableChecks';
import {
  branchLabel, CHECKPOINT_KIND_LABELS, selectableKinds, deleteStep, duplicateStep, insertStep, isBlockStep, kindNeedsValue, moveStep, withAssertion,
  type CheckpointKind, type ReusableBlock,
} from '../../shared-kernel/testCases';
import { StepWaitField } from './StepWaitField';
import { PdfCheckEditor } from './PdfCheckEditor';
import { TableCheckEditor } from './TableCheckEditor';
import type { StepEditing } from './stepEditing';

/** The steps as editable cards: reorder by dragging or with the arrows, copy, remove, and set the check. */
export function StepList({ draft, blocks, onOpenFlow, selectedStep, onSelect, onChangeSteps, onChangeStep }: StepEditing & {
  draft: DraftContent;
  blocks: ReusableBlock[];
  onOpenFlow: () => void;
}) {
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [tableChoice, setTableChoice] = useState(0);
  const tables = tablesFromRecording(draft);
  const chosenTable = tables[Math.min(tableChoice, tables.length - 1)];

  const onAddTableCheck = () => {
    if (!chosenTable) return;
    const step = newTableCheckStep(draft, chosenTable);
    onChangeSteps((steps) => insertStep(steps, step, { ref: null }));
    onSelect(step.id);
  };
  const onAddPdfCheck = () => {
    const step = newPdfCheckStep(draft);
    onChangeSteps((steps) => insertStep(steps, step, { ref: null }));
    onSelect(step.id);
  };
  const { confirm } = useFeedback();

  const onDropStep = (e: DragEvent, targetIndex: number) => {
    e.preventDefault();
    if (dragIndex === null || dragIndex === targetIndex) return;
    const dragged = draft.steps[dragIndex];
    if (dragged?.id) {
      onChangeSteps((steps) => moveStep(steps, dragged.id!, targetIndex));
    }
    setDragIndex(null);
  };

  return (
    <Card as="section" data-testid="case-steps" className="flex flex-col gap-3">
      {draft.steps.length === 0 && <Note>This test case has no steps yet.</Note>}
      {tables.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          {tables.length > 1 && (
            <Field label="Table to check" id="add-table-check-which" className="min-w-[200px]">
              <Select id="add-table-check-which" data-testid="add-table-check-which" value={String(Math.min(tableChoice, tables.length - 1))} onChange={(e) => setTableChoice(Number(e.target.value))}>
                {tables.map((t, i) => <option key={t.label} value={i}>{t.label}</option>)}
              </Select>
            </Field>
          )}
          <Button size="small" data-testid="add-table-check-btn" onClick={onAddTableCheck}>
            <Table2 size={14} aria-hidden="true" /> Add table check
          </Button>
        </div>
      )}
      <div>
        <Button size="small" data-testid="add-pdf-check-btn" onClick={onAddPdfCheck}>
          <FileText size={14} aria-hidden="true" /> Add PDF check
        </Button>
      </div>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {draft.steps.map((s, i) => {
          const sid = s.id ?? `step-${i}`;
          const kind = stepKind(s);
          const block = isBlockStep(s) ? blocks.find((b) => b.id === s.blockId) : undefined;
          const blockOpen = Boolean(expandedBlocks[sid]);
          const selected = selectedStep?.id === s.id;
          return (
            <li
              key={sid}
              draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onDropStep(e, i)}
              data-testid={`step-card-${i}`}
              className={`rounded-[var(--radius-btn)] border p-3 transition-colors ${selected ? 'border-accent bg-accent/5' : 'border-line'} ${s.included === false ? 'opacity-60' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <button
                  type="button"
                  onClick={() => onSelect(sid)}
                  className="flex items-center gap-2 border-0 bg-transparent p-0 text-left font-semibold text-text"
                >
                  <span>Step {i + 1}</span>
                  <Badge tone={kind.tone}>{kind.text}</Badge>
                  {s.branch && <Badge tone="accent">{branchLabel(draft.steps, s)}</Badge>}
                  {s.unsureClick && <Badge tone="warning" title="The recorder was not sure this click was meant. Review it in the side panel." data-testid={`step-unsure-${i}`}>Unsure click</Badge>}
                  {s.optional && <Badge tone="accent">Optional</Badge>}
                  {s.included === false && <Badge tone="danger">Excluded</Badge>}
                </button>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    aria-label={`Move step ${i + 1} up`}
                    data-testid={`step-up-${i}`}
                    disabled={i === 0}
                    onClick={() => onChangeSteps((steps) => moveStep(steps, sid, i - 1))}
                  >
                    <ArrowUp size={13} aria-hidden="true" />
                  </Button>
                  <Button
                    size="small"
                    aria-label={`Move step ${i + 1} down`}
                    data-testid={`step-down-${i}`}
                    disabled={i === draft.steps.length - 1}
                    onClick={() => onChangeSteps((steps) => moveStep(steps, sid, i + 1))}
                  >
                    <ArrowDown size={13} aria-hidden="true" />
                  </Button>
                  <Button
                    size="small"
                    aria-label={`Copy step ${i + 1}`}
                    data-testid={`step-copy-${i}`}
                    onClick={() => {
                      const copyId = `tcs-copy-${crypto.randomUUID().slice(0, 8)}`;
                      onChangeSteps((steps) => duplicateStep(steps, sid, copyId));
                      onSelect(copyId);
                    }}
                  >
                    <Copy size={13} aria-hidden="true" />
                  </Button>
                  <Button
                    size="small"
                    aria-label={`Remove step ${i + 1}`}
                    data-testid={`step-remove-${i}`}
                    onClick={() => void (async () => {
                      const yes = await confirm({ title: `Remove step ${i + 1}?`, text: 'It goes from this test case when you save.', confirm: 'Remove step', kind: 'danger' });
                      if (yes) onChangeSteps((steps) => deleteStep(steps, sid));
                    })()}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {block && (
                <div className="mb-2 rounded-[var(--radius-btn)] border border-line/70 bg-bg/60 p-2">
                  <button
                    type="button"
                    data-testid={`block-expand-${i}`}
                    onClick={() => setExpandedBlocks((prev) => ({ ...prev, [sid]: !blockOpen }))}
                    className="flex w-full items-center gap-1.5 border-0 bg-transparent p-0 text-left text-[12.5px] font-medium text-accent-text"
                  >
                    {blockOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    Block: {block.name} ({block.steps.length} {block.steps.length === 1 ? 'step' : 'steps'})
                  </button>
                  {blockOpen && (
                    <ol className="mt-2 mb-0 flex list-decimal flex-col gap-1 pl-5 text-[12px] text-muted">
                      {block.steps.map((bs, bi) => (
                        <li key={bs.id ?? bi}>{bs.action}</li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {s.decision ? (
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-[13px]">{s.action}</p>
                  <Button size="small" className="self-start" onClick={() => { onSelect(sid); onOpenFlow(); }}>
                    Edit condition and Yes / No paths
                  </Button>
                  <label className="flex items-center gap-1.5 text-[12.5px] text-text">
                    <input
                      type="checkbox"
                      data-testid={`draft-step-included-${i}`}
                      checked={s.included !== false}
                      onChange={(e) => onChangeStep(sid, { included: e.target.checked })}
                    />
                    Included (with both sides)
                  </label>
                </div>
              ) : s.blockId && !s.blockId.startsWith('lib-') ? (
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-[13px]">{s.action}</p>
                  <Note>Its actions and checks come from the flow: to change them, change the flow in the extension.</Note>
                  <StepWaitField id={`step-wait-${i}`} testId={`draft-step-wait-${i}`} value={s} onChange={(wait) => onChangeStep(sid, wait)} />
                  <label className="flex items-center gap-1.5 text-[12.5px] text-text">
                    <input type="checkbox" data-testid={`draft-step-included-${i}`} checked={s.included !== false} onChange={(e) => onChangeStep(sid, { included: e.target.checked })} />
                    Included
                  </label>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <Field label={`Step ${i + 1} action`} id={`step-action-${i}`}>
                    <Input
                      id={`step-action-${i}`}
                      data-testid={`draft-step-action-${i}`}
                      value={s.action}
                      onChange={(e) => onChangeStep(sid, { action: e.target.value })}
                    />
                  </Field>
                  <Field label="Expected result" id={`step-expected-${i}`}>
                    <Input
                      id={`step-expected-${i}`}
                      data-testid={`draft-step-expected-${i}`}
                      value={s.expected}
                      onChange={(e) => onChangeStep(sid, { expected: e.target.value })}
                    />
                  </Field>
                  <StepWaitField id={`step-wait-${i}`} testId={`draft-step-wait-${i}`} value={s} onChange={(wait) => onChangeStep(sid, wait)} />
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Automated check" id={`step-assertion-${i}`} className="min-w-[160px]">
                      <Select
                        id={`step-assertion-${i}`}
                        data-testid={`draft-step-assertion-${i}`}
                        value={s.assertion ?? ''}
                        onChange={(e) => {
                          const val = e.target.value as CheckpointKind | '';
                          onChangeSteps((steps) => steps.map((x) => (x.id === sid ? withAssertion({ ...x, ...(val ? {} : { assertValue: '' }) }, val || null) : x)));
                        }}
                      >
                        <option value="">None (manual)</option>
                        {selectableKinds(s.assertion).map((k) => (
                          <option key={k} value={k}>{CHECKPOINT_KIND_LABELS[k]}</option>
                        ))}
                      </Select>
                    </Field>
                    {s.assertion === 'table' && <div className="basis-full"><TableCheckEditor step={s} index={i} onChangeStep={onChangeStep} /></div>}
                    {s.assertion === 'pdf' && <div className="basis-full"><PdfCheckEditor step={s} index={i} onChangeStep={onChangeStep} /></div>}
                    {s.assertion && s.assertion !== 'table' && kindNeedsValue(s.assertion) && (
                      <Field label="Check value" id={`step-assert-val-${i}`} className="min-w-[180px] flex-1">
                        <Input
                          id={`step-assert-val-${i}`}
                          data-testid={`draft-step-assert-val-${i}`}
                          value={s.assertValue}
                          onChange={(e) => onChangeStep(sid, { assertValue: e.target.value })}
                        />
                      </Field>
                    )}
                    <label className="flex items-center gap-1.5 text-[12.5px] text-text">
                      <input
                        type="checkbox"
                        data-testid={`draft-step-included-${i}`}
                        checked={s.included !== false}
                        onChange={(e) => onChangeStep(sid, { included: e.target.checked })}
                      />
                      Included
                    </label>
                    <label className="flex items-center gap-1.5 text-[12.5px] text-text">
                      <input
                        type="checkbox"
                        data-testid={`draft-step-optional-${i}`}
                        checked={Boolean(s.optional)}
                        onChange={(e) => onChangeStep(sid, { optional: e.target.checked })}
                      />
                      Optional
                    </label>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
