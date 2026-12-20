import { Badge, Button, ThemedSelect } from '@bhramastra/ui';
import { AlertTriangle, Boxes, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { blockStepLabel, isBlockStep, stepsAsUsed } from '../../blocks/model';
import type { ReusableBlock } from '../../blocks/types';
import { CHECKPOINT_KIND_LABELS } from '../../shared/checkpointKinds';
import { notify } from '../../shared/confirm';
import { useBlockStore } from '../../store/useBlockStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { rowsDependingOn } from '../../testcase/dataSets';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../../testcase/types';
import { StepWaitSelect } from './StepWaitSelect';

const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent';

/** A block's steps as they run, read-only. Used in review and in the Blocks view. */
export function BlockStepList({ block, testId }: { block: ReusableBlock; testId: string }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0" data-testid={testId}>
      {block.steps.map((s) => (
        <li key={s.id} className={`flex gap-2 text-[12.5px] leading-snug ${s.included ? '' : 'opacity-50 line-through'}`}>
          <span className="w-5 shrink-0 text-right font-mono text-[11.5px] text-muted">{s.step}</span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="block font-medium text-text">{s.action || 'Untitled step'}</span>
            <span className="block text-muted">
              {s.expected || 'Expected result not written'}
              {s.assertion ? ` · ${CHECKPOINT_KIND_LABELS[s.assertion]}${s.assertValue ? `: ${s.assertValue}` : ''}` : ''}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * One row for a block step: "▶ Sign in · 7 steps". Opened, it shows the block's steps read-only, grouped under
 * its name, so a reviewer sees what actually runs. The steps are changed in the Test repository's Blocks view.
 */
export function BlockStepRow({ tcId, step, locked, defaultOpen }: { tcId: string; step: TestCaseStep & { blockId: string }; locked: boolean; defaultOpen: boolean }) {
  const block = useBlockStore((s) => s.blocks.find((b) => b.id === step.blockId));
  const applyEdit = useTestCaseStore((s) => s.applyEdit);
  const [open, setOpen] = useState(defaultOpen);
  const panelId = `tc-block-${tcId}-${step.id}`;
  const removeStep = () =>
    void applyEdit(tcId, (tc) => ({ ...tc, steps: tc.steps.filter((s) => s.id !== step.id).map((s, i) => ({ ...s, step: i + 1 })) }));

  if (!block) {
    return (
      <li data-testid={`tc-block-step-${step.step}`} className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0">
        <span className="mt-0.5 w-4 shrink-0 text-right font-mono text-[12px] text-muted">{step.step}</span>
        <span role="alert" data-testid={`tc-block-missing-${step.step}`} className="flex min-w-0 flex-1 items-start gap-2 text-[12.5px] text-danger">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          {step.action}: this block was deleted or has not reached this computer. The test fails here until it is restored or the step is removed.
        </span>
        {!locked && (
          <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-danger" aria-label="Remove the missing block step" onClick={removeStep}>
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </li>
    );
  }

  return (
    <li data-testid={`tc-block-step-${step.step}`} className={`border-b border-line last:border-b-0 ${step.included ? '' : 'opacity-50'}`}>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          data-testid={`tc-block-toggle-${step.step}`}
          onClick={() => setOpen(!open)}
          className="flex min-h-[44px] min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left hover:bg-bg/60"
        >
          <span className="mt-0.5 w-4 shrink-0 text-right font-mono text-[12px] text-muted">{step.step}</span>
          <ChevronRight size={15} aria-hidden="true" className={`mt-0.5 shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
          <span className="min-w-0 flex-1 text-[13px] font-semibold text-text [overflow-wrap:anywhere]">{blockStepLabel(block)}</span>
          <Badge tone="accent" size="small" className="mt-0.5 shrink-0"><Boxes size={11} aria-hidden="true" /> Block</Badge>
        </button>
        {!locked && (
          <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-danger" aria-label={`Remove block ${block.name} from this test case`} data-testid={`tc-block-remove-${step.step}`} onClick={removeStep}>
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <div id={panelId} hidden={!open} className="border-l-2 border-accent/40 bg-bg/40 py-3 pl-6 pr-4">
        <p className="m-0 mb-2 text-[11.5px] text-muted">Runs these steps of the block "{block.name}". Change them in Test repository, Blocks; every test case that uses the block changes with it.</p>
        <BlockStepList block={{ ...block, steps: stepsAsUsed(block.steps, step) }} testId={`tc-block-steps-${step.step}`} />
        <div className="mt-2"><StepWaitSelect step={step} disabled={locked} onChange={(wait) => void applyEdit(tcId, (tc) => ({ ...tc, steps: tc.steps.map((s) => (s.id === step.id ? { ...s, ...wait, edited: true } : s)) }))} /></div>
      </div>
    </li>
  );
}

/** Pick a run of steps and save them as a block. */
export function SaveAsBlock({ testCase, recording, onDone }: { testCase: TestCase; recording: () => TestCaseRecording | null; onDone: () => void }) {
  const saveAsBlock = useBlockStore((s) => s.saveAsBlock);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const toggle = (id: string, on: boolean) => setPicked((list) => (on ? [...list, id] : list.filter((x) => x !== id)));
  // A block's steps run the same for every row, so rows that set values in, or end at, these steps have to let go.
  const rows = rowsDependingOn(testCase, picked);
  const save = async () => {
    const id = await saveAsBlock(testCase.id, picked, name, recording(), { releaseRows: rows.length > 0 });
    if (id) {
      notify(`Saved as the block "${name.trim()}"`);
      onDone();
    }
  };
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3" data-testid="tc-save-block">
      <p className="m-0 text-[12px] text-muted">Tick steps that follow each other, such as signing in. They become one block other test cases can use.</p>
      <ul className="m-0 flex list-none flex-col p-0">
        {testCase.steps.map((s) => (
          <li key={s.id}>
            <label className={`flex min-h-[44px] items-center gap-3 text-[12.5px] ${isBlockStep(s) || !s.included ? 'text-muted' : 'cursor-pointer text-text'}`}>
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-[var(--accent)]"
                disabled={isBlockStep(s) || !s.included}
                checked={picked.includes(s.id)}
                data-testid={`tc-pick-step-${s.step}`}
                onChange={(e) => toggle(s.id, e.target.checked)}
              />
              <span className="w-4 shrink-0 text-right font-mono text-[12px] text-muted">{s.step}</span>
              <span className="min-w-0 flex-1 truncate">{s.action || 'Untitled step'}</span>
            </label>
          </li>
        ))}
      </ul>
      <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
        Block name
        <input className={field} value={name} placeholder="Sign in" data-testid="tc-block-name" onChange={(e) => setName(e.target.value)} />
      </label>
      {rows.length > 0 && (
        <p role="note" data-testid="tc-block-rows-notice" className="m-0 text-[12px] text-muted">
          The data rows {rows.join(', ')} set values in, or end at, these steps. A block runs the same for every row, so saving clears those values (a row that ended here is switched off).
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" disabled={picked.length === 0 || !name.trim()} data-testid="tc-block-save" onClick={() => void save()}>
          {rows.length > 0 ? 'Clear row values and save as block' : 'Save as block'} ({picked.length})
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

/** Add a block step at a chosen place. */
export function InsertBlock({ testCase, onDone }: { testCase: TestCase; onDone: () => void }) {
  const blocks = useBlockStore((s) => s.blocks);
  const insertInto = useBlockStore((s) => s.insertInto);
  const [blockId, setBlockId] = useState(blocks[0]?.id ?? '');
  const [at, setAt] = useState(String(testCase.steps.length));
  if (blocks.length === 0) {
    return <p className="m-0 border-b border-line px-4 py-3 text-[12.5px] text-muted" data-testid="tc-insert-none">No blocks yet. Select steps and save them as a block first.</p>;
  }
  const positions = [
    ...testCase.steps.map((s, i) => ({ value: String(i), label: `Before step ${s.step}` })),
    { value: String(testCase.steps.length), label: 'At the end' },
  ];
  const insert = async () => {
    if (await insertInto(testCase.id, blockId, Number(at))) onDone();
  };
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3" data-testid="tc-insert-block">
      <div className="grid grid-cols-2 gap-2">
        <ThemedSelect id={`tc-insert-block-${testCase.id}`} testId="tc-insert-which" ariaLabel="Block to insert" value={blockId} options={blocks.map((b) => ({ value: b.id, label: blockStepLabel(b) }))} onChange={setBlockId} />
        <ThemedSelect id={`tc-insert-at-${testCase.id}`} testId="tc-insert-at" ariaLabel="Where to insert it" value={at} options={positions} onChange={setAt} />
      </div>
      <div className="flex gap-2">
        <Button variant="primary" data-testid="tc-insert-confirm" disabled={!blockId} onClick={() => void insert()}>Insert block</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
