import { selectorOf } from '../locators/playwright';
import type { HealedLocator } from '../regression/types';
import type { TestCase, TestCaseRecording } from './types';

/**
 * Accepting a heal from the run view. The panel depends on this type, not on how a heal is stored, so the element
 * library can later update its shared entry instead of one test case.
 */
export type HealAcceptor = (heal: HealedLocator, tc: TestCase) => Promise<void>;

/**
 * The recording with the healed candidate as the action's selected locator, or null when there is nothing to
 * change: no such action, or a candidate the action never recorded. Pure. Test cases and blocks both use it.
 */
export function healRecording(recording: TestCaseRecording | undefined, actionId: string, candidateId: string): TestCaseRecording | null {
  const action = recording?.actions.find((a) => a.id === actionId);
  const candidate = action?.locator?.candidates.find((c) => c.id === candidateId);
  if (!recording || !action?.locator || !candidate || action.locator.selectedId === candidate.id) return null;
  const locator = { ...action.locator, selectedId: candidate.id, selector: selectorOf(candidate.steps) };
  return { ...recording, actions: recording.actions.map((a) => (a.id === action.id ? { ...a, locator } : a)) };
}

/** The test case with the healed candidate as the action's selected locator. Returns the same test case when nothing changes. */
export function acceptHeal(tc: TestCase, heal: HealedLocator): TestCase {
  const recording = healRecording(tc.recording, heal.actionId, heal.candidateId);
  return recording ? { ...tc, recording } : tc;
}
