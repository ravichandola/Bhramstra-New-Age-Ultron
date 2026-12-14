import { inlinedFrom } from '../../blocks/expand';
import type { ReusableBlock } from '../../blocks/types';
import type { HealedLocator } from '../../regression/types';
import { useBlockStore } from '../../store/useBlockStore';
import { useElementStore } from '../../store/useElementStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { HealAcceptor } from '../../testcase/heal';
import type { TestCase } from '../../testcase/types';

/** Where an accepted heal is saved. Each returns false when the healed step is not its to change. */
export interface HealTargets {
  /** The shared element the step is linked to: heals every test case that acts on it. */
  element: (tc: TestCase, actionId: string, candidateId: string) => Promise<boolean>;
  /** The reusable block the step came from: heals every test case that runs the block. */
  block: (blockId: string, actionId: string, candidateId: string) => Promise<boolean>;
  blocks: () => readonly ReusableBlock[];
  /** The test case's own recording: heals this test case only. */
  testCase: HealAcceptor;
}

/**
 * Accept a heal where it fixes the most tests. A step inlined from a block is looked up in the block (its element
 * first, then the block's own recording); any other step in the test case (its element first, then the test case).
 */
export function routeHeal(targets: HealTargets): HealAcceptor {
  return async (heal: HealedLocator, tc: TestCase) => {
    const inlined = inlinedFrom(heal.actionId);
    if (inlined) {
      const blockId = tc.steps.find((s) => s.id === inlined.blockStepId)?.blockId;
      const block = blockId ? targets.blocks().find((b) => b.id === blockId) : undefined;
      if (!block) throw new Error('The block this step came from is no longer in the test case.');
      // The element library looks the step up in a recording: give it the block's.
      if (await targets.element({ ...tc, recording: block.recording }, inlined.actionId, heal.candidateId)) return;
      if (await targets.block(block.id, inlined.actionId, heal.candidateId)) return;
      throw new Error(useBlockStore.getState().error ?? 'Could not save the healed locator in the block.');
    }
    if (await targets.element(tc, heal.actionId, heal.candidateId)) return;
    await targets.testCase(heal, tc);
  };
}

/** Accept a heal into the test case's own recording: for a step that is not shared. */
export const acceptHealInTestCase: HealAcceptor = async (heal, tc) => {
  const store = useTestCaseStore.getState();
  if (await store.acceptHeal(tc.id, heal)) return;
  const error = useTestCaseStore.getState().error;
  throw new Error(error?.id === tc.id ? error.message : 'Could not save the healed locator.');
};

export const acceptHeal: HealAcceptor = routeHeal({
  element: (tc, actionId, candidateId) => useElementStore.getState().acceptHeal(tc, actionId, candidateId),
  block: (blockId, actionId, candidateId) => useBlockStore.getState().acceptHeal(blockId, actionId, candidateId),
  blocks: () => useBlockStore.getState().blocks,
  testCase: acceptHealInTestCase,
});
