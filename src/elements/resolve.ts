import type { TestCaseTransform } from '../testcase/prepare';
import type { TestCaseStep } from '../testcase/types';
import type { ActionItem, CheckpointItem } from '../types/session';
import type { SharedElement } from './types';

type Located = Pick<ActionItem, 'locator' | 'selector' | 'frameSelector' | 'elementId'>;

/** The item with the element's current locator, selector and frame. Same object when it is not linked or already current. */
function located<T extends Located>(item: T, byId: ReadonlyMap<string, SharedElement>): T {
  const element = item.elementId ? byId.get(item.elementId) : undefined;
  if (!element) return item;
  if (item.locator === element.locator && item.selector === element.selector && item.frameSelector === element.frameSelector) return item;
  const { frameSelector: _old, ...rest } = item;
  return { ...rest, locator: element.locator, selector: element.selector, ...(element.frameSelector ? { frameSelector: element.frameSelector } : {}) } as T;
}

/**
 * A step's target is a copy of its action's selector taken when the steps were written. Where the reviewer left it
 * as it was, it follows the element too; a target the reviewer changed stays theirs.
 */
function retarget(steps: TestCaseStep[], before: readonly ActionItem[], after: readonly ActionItem[]): TestCaseStep[] {
  const moved = new Map<string, { from: ActionItem; to: ActionItem }>();
  before.forEach((a, i) => {
    if (after[i] !== a) moved.set(a.id, { from: a, to: after[i]! });
  });
  if (!moved.size) return steps;
  return steps.map((s) => {
    const m = s.actionId ? moved.get(s.actionId) : undefined;
    if (!m || s.target !== m.from.selector) return s;
    const { frameSelector: _old, ...rest } = s;
    const frame = s.frameSelector === m.from.frameSelector ? m.to.frameSelector : s.frameSelector;
    return { ...rest, target: m.to.selector, ...(frame ? { frameSelector: frame } : {}) };
  });
}

/**
 * Pipeline stage: every action and check that points at a library element is replayed with the element's current
 * locator. Unlinked items, and links to elements that are not in the library, stay as recorded. Pure: the stored
 * test case is not changed, and it is returned as is when nothing applies. Runs first in the preparer.
 */
export function resolveElements(library: readonly SharedElement[]): TestCaseTransform {
  const byId = new Map(library.map((e) => [e.id, e]));
  return (tc) => {
    const recording = tc.recording;
    if (!recording || !byId.size) return tc;
    const actions = recording.actions.map((a) => located(a, byId));
    const checkpoints = recording.checkpoints.map((c: CheckpointItem) => located(c, byId));
    const same = actions.every((a, i) => a === recording.actions[i]) && checkpoints.every((c, i) => c === recording.checkpoints[i]);
    if (same) return tc;
    return { ...tc, steps: retarget(tc.steps, recording.actions, actions), recording: { ...recording, actions, checkpoints } };
  };
}
