import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { HealAcceptor } from '../../testcase/heal';

/**
 * Accept a heal into the test case itself. The run view takes any HealAcceptor, so the element library can
 * replace this with one that updates the shared element every test case points at.
 */
export const acceptHealInTestCase: HealAcceptor = async (heal, tc) => {
  const store = useTestCaseStore.getState();
  if (await store.acceptHeal(tc.id, heal)) return;
  const error = useTestCaseStore.getState().error;
  throw new Error(error?.id === tc.id ? error.message : 'Could not save the healed locator.');
};
