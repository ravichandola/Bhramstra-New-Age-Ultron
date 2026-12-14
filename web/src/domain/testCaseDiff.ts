import { branchLabel } from '../shared-kernel/testCases';
import type { PublishedSnapshot, SharedTestCase, SharedTestCaseStep } from './testCase';

export interface DiffItem {
  key: string;
  label: string;
  detail: string;
  tone: 'accent' | 'success' | 'danger';
}

export function computeRevisionDiff(
  prev: PublishedSnapshot,
  next: Pick<SharedTestCase, 'title' | 'objective' | 'preconditions' | 'dataSets'> & { steps: readonly SharedTestCaseStep[] },
): DiffItem[] {
  const items: DiffItem[] = [];
  if (prev.title !== next.title) {
    items.push({ key: 'title', label: 'Title changed', detail: `"${prev.title}" → "${next.title}"`, tone: 'accent' });
  }

  const textChange = (key: string, label: string, before: string | undefined, after: string | undefined) => {
    if ((before ?? '') !== (after ?? '')) {
      items.push({ key, label, detail: `"${before ?? ''}" → "${after ?? ''}"`, tone: 'accent' });
    }
  };
  textChange('objective', 'Objective changed', prev.objective, next.objective);
  textChange('preconditions', 'Preconditions changed', prev.preconditions, next.preconditions);

  // The same fallback id that loading a test case gives a step without one.
  const stepId = (s: SharedTestCaseStep, i: number) => s.id || `step-${i + 1}`;
  const prevById = new Map(prev.steps.map((s, i) => [stepId(s, i), { step: s, index: i }]));
  const nextById = new Map(next.steps.map((s, i) => [stepId(s, i), { step: s, index: i }]));

  for (let i = 0; i < next.steps.length; i++) {
    const s = next.steps[i]!;
    const id = stepId(s, i);
    const old = prevById.get(id);
    if (!old) {
      items.push({ key: `add-${id}`, label: `Added step ${i + 1}`, detail: s.action || 'Untitled step', tone: 'success' });
      continue;
    }
    if (old.index !== i) {
      items.push({ key: `move-${id}`, label: `Reordered "${s.action || `Step ${i + 1}`}"`, detail: `Position ${old.index + 1} → ${i + 1}`, tone: 'accent' });
    }
    textChange(`action-${id}`, `Action changed on step ${i + 1}`, old.step.action, s.action);
    textChange(`expected-${id}`, `Expected result changed on step ${i + 1}`, old.step.expected, s.expected);
    if ((old.step.assertion ?? '') !== (s.assertion ?? '') || (old.step.assertValue ?? '') !== (s.assertValue ?? '')) {
      const before = old.step.assertion ? `${old.step.assertion}${old.step.assertValue ? ` (${old.step.assertValue})` : ''}` : 'none';
      const after = s.assertion ? `${s.assertion}${s.assertValue ? ` (${s.assertValue})` : ''}` : 'none';
      items.push({ key: `assert-${id}`, label: `Assertion changed on step ${i + 1}`, detail: `${before} → ${after}`, tone: 'accent' });
    }
    if (`${old.step.branch?.decisionId}:${old.step.branch?.path}` !== `${s.branch?.decisionId}:${s.branch?.path}`) {
      items.push({ key: `side-${id}`, label: `Branch changed on step ${i + 1}`, detail: branchLabel(next.steps, s) || 'Now on the main path', tone: 'accent' });
    }
    if ((old.step.timeoutSec ?? 0) !== (s.timeoutSec ?? 0)) {
      const words = (sec?: number) => (sec ? `${sec}s` : 'usual');
      items.push({ key: `wait-${id}`, label: `Wait time changed on step ${i + 1}`, detail: `${words(old.step.timeoutSec)} → ${words(s.timeoutSec)}`, tone: 'accent' });
    }
    if (Boolean(old.step.optional) !== Boolean(s.optional)) {
      items.push({ key: `opt-${id}`, label: `Optional state changed on step ${i + 1}`, detail: s.optional ? 'Required → Optional' : 'Optional → Required', tone: 'accent' });
    }
    if ((old.step.included !== false) !== (s.included !== false)) {
      items.push({ key: `inc-${id}`, label: `Included state changed on step ${i + 1}`, detail: s.included !== false ? 'Excluded → Included' : 'Included → Excluded', tone: 'accent' });
    }
    if (old.step.blockId !== s.blockId) {
      items.push({ key: `blk-${id}`, label: `Block reference changed on step ${i + 1}`, detail: `${old.step.blockId ?? 'none'} → ${s.blockId ?? 'none'}`, tone: 'accent' });
    }
  }

  for (let i = 0; i < prev.steps.length; i++) {
    const s = prev.steps[i]!;
    const id = stepId(s, i);
    if (!nextById.has(id)) {
      items.push({ key: `rem-${id}`, label: `Removed step ${i + 1}`, detail: s.action || 'Untitled step', tone: 'danger' });
    }
  }

  const prevRows = new Map((prev.data_sets ?? []).map((r) => [r.id, r]));
  const nextRows = new Map((next.dataSets ?? []).map((r) => [r.id, r]));
  // Key order differs between the stored jsonb and a row edited here.
  const canonical = (v: unknown) =>
    JSON.stringify(v, (_, x: unknown) =>
      x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x,
    );
  for (const [id, row] of nextRows) {
    const old = prevRows.get(id);
    if (!old) items.push({ key: `row-add-${id}`, label: 'Added data row', detail: row.name, tone: 'success' });
    else if (canonical(old) !== canonical(row)) {
      items.push({ key: `row-${id}`, label: 'Data row changed', detail: row.name, tone: 'accent' });
    }
  }
  for (const [id, row] of prevRows) {
    if (!nextRows.has(id)) items.push({ key: `row-rem-${id}`, label: 'Removed data row', detail: row.name, tone: 'danger' });
  }

  return items;
}
