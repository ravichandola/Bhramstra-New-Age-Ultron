import { Badge, Button, EmptyState, ThemedSelect } from '@bhramastra/ui';
import { Boxes, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { blockUsage } from '../../blocks/model';
import type { ReusableBlock } from '../../blocks/types';
import { selectableKinds, CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../../shared/checkpointKinds';
import { confirmAction, confirmAndDelete, notify } from '../../shared/confirm';
import { useBlockStore, usedInSentence } from '../../store/useBlockStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { TestCase, TestCaseStep } from '../../testcase/types';
import type { CheckpointKind } from '../../types/session';
import { withAssertion } from '../../testcase/checks';
import { BlockStepList } from '../review/BlockSteps';
import { field, iconButton, listCard } from './ui';

const area = `${field} field-sizing-content min-h-[40px] resize-none`;
const label = 'flex flex-col gap-1 text-[12px] font-medium text-muted';

/** "Used in N test cases; your change applies to all of them." Shown before a change is saved. */
function impactSentence(users: readonly TestCase[]): string {
  if (users.length === 0) return 'No test case uses this block yet.';
  return `Used in ${users.length} ${users.length === 1 ? 'test case' : 'test cases'}; your change applies to all of them.`;
}

/** The block's steps in a draft: action, expected result, check and kept/removed. Saved together after a warning. */
function BlockEditor({ block, users, onClose }: { block: ReusableBlock; users: TestCase[]; onClose: () => void }) {
  const saveSteps = useBlockStore((s) => s.saveSteps);
  const rename = useBlockStore((s) => s.rename);
  const [name, setName] = useState(block.name);
  const [steps, setSteps] = useState<TestCaseStep[]>(block.steps);
  const patch = (id: string, change: Partial<TestCaseStep>) =>
    setSteps((list) => list.map((s) => {
      if (s.id !== id) return s;
      const next = { ...s, ...change, ...('included' in change ? {} : { edited: true }) };
      return 'assertion' in change ? withAssertion(next, next.assertion) : next;
    }));

  const save = async () => {
    if (users.length > 0) {
      const ok = await confirmAction({
        title: `Save changes to "${block.name}"?`,
        description: impactSentence(users),
        details: users.map((t) => t.title || 'Untitled test case'),
        confirmLabel: 'Save for all',
        tone: 'warning',
      });
      if (!ok) return;
    }
    const renamed = name.trim() === block.name || (await rename(block.id, name));
    if (renamed && (await saveSteps(block.id, steps))) {
      notify(`Block "${name.trim()}" saved`);
      onClose();
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t border-line p-3" data-testid={`block-editor-${block.id}`}>
      <label className={label}>
        Name
        <input className={field} value={name} data-testid="block-edit-name" onChange={(e) => setName(e.target.value)} />
      </label>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {steps.map((s) => (
          <li key={s.id} className={`flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-card p-3 ${s.included ? '' : 'opacity-60'}`}>
            <span className="text-[12px] font-semibold text-muted">Step {s.step}</span>
            <label className={label}>
              Action
              <textarea rows={1} className={area} value={s.action} data-testid={`block-edit-action-${s.step}`} onChange={(e) => patch(s.id, { action: e.target.value })} />
            </label>
            <label className={label}>
              Expected result
              <textarea rows={1} className={area} value={s.expected} data-testid={`block-edit-expected-${s.step}`} onChange={(e) => patch(s.id, { expected: e.target.value })} />
            </label>
            <div className={label}>
              Automated check
              <ThemedSelect
                id={`block-check-${block.id}-${s.id}`}
                testId={`block-edit-check-${s.step}`}
                ariaLabel={`Automated check of step ${s.step}`}
                value={s.assertion ?? ''}
                options={[{ value: '', label: 'None (manual)' }, ...selectableKinds(s.assertion).map((k) => ({ value: k, label: CHECKPOINT_KIND_LABELS[k] }))]}
                onChange={(value) => patch(s.id, { assertion: (value || null) as CheckpointKind | null })}
              />
            </div>
            {s.assertion && kindNeedsValue(s.assertion) && (
              <label className={label}>
                Data
                <textarea rows={1} className={area} value={s.assertValue} data-testid={`block-edit-value-${s.step}`} onChange={(e) => patch(s.id, { assertValue: e.target.value })} />
              </label>
            )}
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[12.5px] text-text">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={s.included} data-testid={`block-edit-include-${s.step}`} onChange={(e) => patch(s.id, { included: e.target.checked })} />
              Keep this step
            </label>
          </li>
        ))}
      </ol>
      <p data-testid="block-impact" role="note" className="m-0 rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-text">
        {impactSentence(users)}
      </p>
      <div className="flex gap-2">
        <Button variant="primary" data-testid="block-edit-save" onClick={() => void save()}>Save block</Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

function BlockRow({ block, users }: { block: ReusableBlock; users: TestCase[] }) {
  const remove = useBlockStore((s) => s.remove);
  const testCases = useTestCaseStore((s) => s.testCases);
  const [editing, setEditing] = useState(false);
  const kept = block.steps.filter((s) => s.included).length;

  const onDelete = async () => {
    if (users.length > 0) {
      notify(`"${block.name}" cannot be deleted. ${usedInSentence(users)} Remove it from them first.`, 'warning');
      return;
    }
    await confirmAndDelete({ title: `Delete the block "${block.name}"?`, description: 'No test case uses it. Its steps are removed.', confirmLabel: 'Delete block' }, async () => { await remove(block.id, testCases); }, 'Block deleted');
  };

  return (
    <li className={`${listCard} min-w-0`} data-testid={`block-${block.id}`}>
      <div className="flex items-center gap-2 p-3 pr-1">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-text">{block.name}</span>
          <span className="block text-[12px] text-muted">
            {kept} {kept === 1 ? 'step' : 'steps'} · <span data-testid={`block-used-${block.id}`}>Used in {users.length} {users.length === 1 ? 'test case' : 'test cases'}</span>
            {block.recordingPath ? ' · downloading its recording' : ''}
          </span>
        </span>
        {block.workspaceId && <Badge size="small">Shared</Badge>}
        <button type="button" className={iconButton} aria-label={`Edit ${block.name}`} aria-expanded={editing} data-testid={`block-edit-${block.id}`} onClick={() => setEditing(!editing)}>
          <Pencil size={16} aria-hidden="true" />
        </button>
        <button type="button" className={`${iconButton} hover:!bg-danger/10 hover:!text-danger`} aria-label={`Delete ${block.name}`} data-testid={`block-delete-${block.id}`} onClick={() => void onDelete()}>
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
      {editing ? (
        <BlockEditor block={block} users={users} onClose={() => setEditing(false)} />
      ) : (
        <div className="flex flex-col gap-2 border-t border-line px-3 pb-3 pt-2">
          <details>
            <summary className="flex min-h-[36px] cursor-pointer items-center text-[12px] text-muted">Steps ({kept})</summary>
            <BlockStepList block={block} testId={`block-steps-${block.id}`} />
          </details>
          {users.length > 0 && (
            <details>
              <summary className="flex min-h-[36px] cursor-pointer items-center text-[12px] text-muted">Used by</summary>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[12.5px] text-text" data-testid={`block-users-${block.id}`}>
                {users.map((t) => <li key={t.id}>{t.title || 'Untitled test case'}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Blocks: parts of journeys recorded once and used by many test cases. Each shows who uses it; editing one
 * changes all of them, so the editor says so before saving, and a used block cannot be deleted.
 */
export function BlocksPanel() {
  const blocks = useBlockStore((s) => s.blocks);
  const error = useBlockStore((s) => s.error);
  const load = useBlockStore((s) => s.load);
  const testCases = useTestCaseStore((s) => s.testCases);
  const usage = useMemo(() => blockUsage(blocks, testCases), [blocks, testCases]);

  useEffect(() => {
    void load();
  }, [load]);

  if (blocks.length === 0) {
    return (
      <EmptyState
        testId="blocks-empty"
        icon={Boxes}
        title="No blocks yet"
        hint="In Review, open a test case, choose Save as block and tick steps such as signing in. Other test cases can then insert that block instead of recording it again."
      />
    );
  }

  return (
    <section aria-label="Blocks" data-testid="blocks-section" className="flex flex-col gap-3">
      {error && <p role="alert" data-testid="blocks-error" className="m-0 text-[12.5px] text-danger">{error}</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {blocks.map((b) => <BlockRow key={b.id} block={b} users={usage.get(b.id) ?? []} />)}
      </ul>
    </section>
  );
}
