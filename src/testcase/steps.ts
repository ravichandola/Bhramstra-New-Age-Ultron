import { hasBranching, normalizeBranches, removeFromBranches, swapSibling } from './branches';
import type { TestCaseStep } from './types';

/** Steps run in array order, so `step` is always the 1-based position. */
export const renumber = (steps: readonly TestCaseStep[]): TestCaseStep[] => steps.map((s, i) => (s.step === i + 1 ? s : { ...s, step: i + 1 }));

/**
 * The step moved to `toIndex` (clamped to the list). Unchanged when the step is not there. With branches, a step
 * takes the side of the step it moves onto, and an If moves among its neighbours with everything under it.
 */
export function moveStep(steps: readonly TestCaseStep[], stepId: string, toIndex: number): TestCaseStep[] {
  const from = steps.findIndex((s) => s.id === stepId);
  if (from === -1) return [...steps];
  const to = Math.max(0, Math.min(steps.length - 1, Math.trunc(toIndex)));
  const next = [...steps];
  if (!hasBranching(steps)) {
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    return renumber(next);
  }
  if (to === from) return next;
  if (next[from]!.decision) return swapSibling(steps, stepId, to > from ? 1 : -1);
  const onto = next[to]!;
  const [moved] = next.splice(from, 1);
  const { branch: _old, ...rest } = moved!;
  next.splice(to, 0, onto.branch ? { ...rest, branch: onto.branch } : rest);
  return renumber(normalizeBranches(next));
}

/**
 * A copy of the step right after it. The copy replays the same recorded action, so it keeps `actionId`;
 * it is marked edited because a person added it.
 */
export function duplicateStep(steps: readonly TestCaseStep[], stepId: string, newId: string): TestCaseStep[] {
  const at = steps.findIndex((s) => s.id === stepId);
  if (at === -1) return [...steps];
  const next = [...steps];
  next.splice(at + 1, 0, { ...steps[at]!, id: newId, edited: true });
  return renumber(normalizeBranches(next));
}

/** The steps without this one. Unchanged when it is not there. The steps under a removed If stay. */
export function deleteStep(steps: readonly TestCaseStep[], stepId: string): TestCaseStep[] {
  if (hasBranching(steps)) return removeFromBranches(steps, stepId);
  return renumber(steps.filter((s) => s.id !== stepId));
}
