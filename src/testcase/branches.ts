import { CHECKPOINT_KIND_LABELS } from '../shared/checkpointKinds';
import type { CheckpointKind } from '../types/session';
import type { TestCaseStep } from './types';

/**
 * If / Else in a test case. The steps stay one list: an **If step** (`decision`) checks a condition without
 * failing the test, and the steps that name it in `branch` run only on that side. After both sides the test
 * carries on with the steps that have no branch. A list without any of this behaves exactly as before.
 *
 * The list is kept in reading order (the If, its "yes" steps, its "no" steps, then what follows), so the order
 * people see is the order a run takes.
 */

export type BranchPath = 'then' | 'else';

export interface BranchRef {
  decisionId: string;
  path: BranchPath;
}

export interface BranchNode {
  step: TestCaseStep;
  /** Both empty unless the step is an If. */
  then: BranchNode[];
  else: BranchNode[];
}

export const hasBranching = (steps: readonly TestCaseStep[]): boolean => steps.some((s) => s.decision || s.branch);

/** The same step on the given side, or on the main path. */
const placed = (step: TestCaseStep, ref: BranchRef | undefined): TestCaseStep => {
  const { branch: _old, ...rest } = step;
  return ref ? { ...rest, branch: ref } : rest;
};

/** The steps as a tree. A step that points at no earlier If belongs to the main path. */
export function toTree(steps: readonly TestCaseStep[]): BranchNode[] {
  const root: BranchNode[] = [];
  const nodes = new Map<string, BranchNode>();
  for (const step of steps) {
    const node: BranchNode = { step, then: [], else: [] };
    const parent = step.branch ? nodes.get(step.branch.decisionId) : undefined;
    (parent?.step.decision ? parent[step.branch!.path] : root).push(node);
    nodes.set(step.id, node);
  }
  return root;
}

export function fromTree(tree: readonly BranchNode[]): TestCaseStep[] {
  const out: TestCaseStep[] = [];
  const walk = (nodes: readonly BranchNode[], ref: BranchRef | undefined) => {
    for (const node of nodes) {
      out.push({ ...placed(node.step, ref), step: out.length + 1 });
      if (node.step.decision) {
        walk(node.then, { decisionId: node.step.id, path: 'then' });
        walk(node.else, { decisionId: node.step.id, path: 'else' });
      }
    }
  };
  walk(tree, undefined);
  return out;
}

/** Reading order, with impossible branch references removed. */
export const normalizeBranches = (steps: readonly TestCaseStep[]): TestCaseStep[] =>
  hasBranching(steps) ? fromTree(toTree(steps)) : [...steps];

/** The steps a run replays: the included ones. An excluded If takes both its sides with it. */
export function activeSteps(steps: readonly TestCaseStep[]): TestCaseStep[] {
  const keep = (nodes: readonly BranchNode[]): BranchNode[] =>
    nodes.filter((n) => n.step.included).map((n) => ({ step: n.step, then: keep(n.then), else: keep(n.else) }));
  return hasBranching(steps) ? fromTree(keep(toTree(steps))) : steps.filter((s) => s.included);
}

/** Every If a step sits under, outermost first. */
export function branchChain(steps: readonly TestCaseStep[], step: TestCaseStep): BranchRef[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const chain: BranchRef[] = [];
  let ref = step.branch;
  while (ref && chain.length < steps.length) {
    chain.unshift(ref);
    ref = byId.get(ref.decisionId)?.branch;
  }
  return chain;
}

/** "If step 3 is yes", or an empty string for a step on the main path. */
export function branchLabel(steps: readonly TestCaseStep[], step: TestCaseStep): string {
  return branchChain(steps, step)
    .map((ref) => `If step ${steps.findIndex((s) => s.id === ref.decisionId) + 1} is ${ref.path === 'then' ? 'yes' : 'no'}`)
    .join(' · ');
}

/** The condition of an If step in words. */
export function conditionText(step: Pick<TestCaseStep, 'assertion' | 'assertValue' | 'target'>): string {
  if (!step.assertion) return 'no condition chosen';
  const label = CHECKPOINT_KIND_LABELS[step.assertion];
  const subject = step.assertion === 'url_matches' || step.target.trim() === 'body' ? '' : ` of ${step.target.trim() || 'an element not chosen yet'}`;
  return `${label}${step.assertValue ? ` "${step.assertValue}"` : ''}${subject}`;
}

export interface Condition {
  assertion: CheckpointKind;
  assertValue: string;
  /** Selector of the element checked; `body` for text anywhere on the page, empty for the address. */
  target: string;
  frameSelector?: string;
}

/** The step with this condition, its sentence kept in step with it. */
export function withCondition(step: TestCaseStep, condition: Partial<Condition>): TestCaseStep {
  const next = { ...step, ...condition, edited: true };
  const text = conditionText(next);
  return { ...next, action: `If ${text}`, expected: text };
}

export function newDecisionStep(id: string): TestCaseStep {
  return withCondition(
    { id, decision: true, step: 0, action: '', expected: '', assertion: null, assertValue: '', target: '', observed: 'Added in web editor', validation: 'inferred', included: true, edited: true },
    { assertion: 'text_contains', assertValue: '', target: 'body' },
  );
}

export interface Place {
  /** Null is the main path. */
  ref: BranchRef | null;
  /** The step to put it before; at the end of the path when absent. */
  beforeId?: string;
}

function findNode(nodes: BranchNode[], id: string): { list: BranchNode[]; index: number; node: BranchNode } | null {
  for (const [index, node] of nodes.entries()) {
    if (node.step.id === id) return { list: nodes, index, node };
    const inside = findNode(node.then, id) ?? findNode(node.else, id);
    if (inside) return inside;
  }
  return null;
}

function listAt(tree: BranchNode[], ref: BranchRef | null): BranchNode[] | null {
  if (!ref) return tree;
  const found = findNode(tree, ref.decisionId);
  return found?.node.step.decision ? found.node[ref.path] : null;
}

function insert(tree: BranchNode[], node: BranchNode, place: Place): boolean {
  const list = listAt(tree, place.ref);
  if (!list) return false;
  const at = place.beforeId ? list.findIndex((n) => n.step.id === place.beforeId) : -1;
  list.splice(at === -1 ? list.length : at, 0, node);
  return true;
}

export function insertStep(steps: readonly TestCaseStep[], step: TestCaseStep, place: Place): TestCaseStep[] {
  const tree = toTree(steps);
  return insert(tree, { step, then: [], else: [] }, place) ? fromTree(tree) : [...steps];
}

/** Moves a step, and for an If everything under it. Unchanged when that would put an If inside itself. */
export function moveToPlace(steps: readonly TestCaseStep[], stepId: string, place: Place): TestCaseStep[] {
  const tree = toTree(steps);
  const found = findNode(tree, stepId);
  if (!found || place.beforeId === stepId) return [...steps];
  found.list.splice(found.index, 1);
  return insert(tree, found.node, place) ? fromTree(tree) : [...steps];
}

/** Swaps a step (with everything under it) with its neighbour on the same side. */
export function swapSibling(steps: readonly TestCaseStep[], stepId: string, delta: -1 | 1): TestCaseStep[] {
  const tree = toTree(steps);
  const found = findNode(tree, stepId);
  const other = found ? found.index + delta : -1;
  if (!found || other < 0 || other >= found.list.length) return [...steps];
  [found.list[found.index], found.list[other]] = [found.list[other]!, found.list[found.index]!];
  return fromTree(tree);
}

/** Removes one step. The steps under a removed If stay, where it was. */
export function removeFromBranches(steps: readonly TestCaseStep[], stepId: string): TestCaseStep[] {
  const tree = toTree(steps);
  const found = findNode(tree, stepId);
  if (!found) return [...steps];
  found.list.splice(found.index, 1, ...found.node.then, ...found.node.else);
  return fromTree(tree);
}
