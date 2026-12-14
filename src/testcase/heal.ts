import { selectorOf } from '../locators/playwright';
import type { HealedLocator } from '../regression/types';
import type { TestCase } from './types';

/**
 * Accepting a heal from the run view. The panel depends on this type, not on how a heal is stored, so the element
 * library can later update its shared entry instead of one test case.
 */
export type HealAcceptor = (heal: HealedLocator, tc: TestCase) => Promise<void>;

/**
 * The test case with the healed candidate as the action's selected locator. Pure. Returns the same test case when
 * there is nothing to change: no recording, no such action, or a candidate the action never recorded.
 */
export function acceptHeal(tc: TestCase, heal: HealedLocator): TestCase {
  const actions = tc.recording?.actions;
  const action = actions?.find((a) => a.id === heal.actionId);
  const candidate = action?.locator?.candidates.find((c) => c.id === heal.candidateId);
  if (!tc.recording || !actions || !action?.locator || !candidate || action.locator.selectedId === candidate.id) return tc;
  const locator = { ...action.locator, selectedId: candidate.id, selector: selectorOf(candidate.steps) };
  return {
    ...tc,
    recording: { ...tc.recording, actions: actions.map((a) => (a.id === action.id ? { ...a, locator } : a)) },
  };
}
