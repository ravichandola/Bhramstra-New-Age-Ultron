import { useElementStore } from '../../store/useElementStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { HealAcceptor } from '../../testcase/heal';

/** Accept a heal into the test case's own recording: for a step that is not linked to a shared element. */
export const acceptHealInTestCase: HealAcceptor = async (heal, tc) => {
  const store = useTestCaseStore.getState();
  if (await store.acceptHeal(tc.id, heal)) return;
  const error = useTestCaseStore.getState().error;
  throw new Error(error?.id === tc.id ? error.message : 'Could not save the healed locator.');
};

/**
 * Accept a heal where it fixes the most tests: a step linked to a shared element updates that element, so every
 * test case that points at it is healed at once. Otherwise only this test case changes.
 */
export function acceptHealPreferringLibrary(
  library: { acceptHeal: (tc: Parameters<HealAcceptor>[1], actionId: string, candidateId: string) => Promise<boolean> },
  fallback: HealAcceptor
): HealAcceptor {
  return async (heal, tc) => {
    if (await library.acceptHeal(tc, heal.actionId, heal.candidateId)) return;
    await fallback(heal, tc);
  };
}

export const acceptHeal: HealAcceptor = (heal, tc) =>
  acceptHealPreferringLibrary(useElementStore.getState(), acceptHealInTestCase)(heal, tc);
