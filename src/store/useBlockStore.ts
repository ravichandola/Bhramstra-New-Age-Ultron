import { create } from 'zustand';
import { shareBlock } from '../backend/blockSync';
import { canReview, shareTarget } from '../backend/shareTarget';
import { tagForWorkspace, visibleHere } from '../backend/recordSync';
import { type CreateBlockOptions, blockUsage, createBlockFromSteps, insertBlockStep, renameBlock, setBlockSteps } from '../blocks/model';
import { dexieBlockRepository, type BlockRepository } from '../blocks/repository';
import type { ReusableBlock } from '../blocks/types';
import { db } from '../storage/db';
import { healRecording } from '../testcase/heal';
import { snapshotRecording } from '../testcase/recording';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../testcase/types';
import { useTestCaseStore } from './useTestCaseStore';

let repository: BlockRepository = dexieBlockRepository;
/** Swap where blocks are kept (tests use the in-memory one). */
export function setBlockRepository(next: BlockRepository): void {
  repository = next;
}

interface BlockState {
  /** Blocks of this computer and of the open workspace, by name. */
  blocks: ReusableBlock[];
  /** The last problem, shown next to what caused it. */
  error: string | null;
  load: () => Promise<void>;
  /**
   * Save a run of steps of a draft test case as a block, and put one block step in their place. A draft without a
   * stored recording uses `recording` (the live one) or its saved run. Returns the block id, or null.
   */
  saveAsBlock: (testCaseId: string, stepIds: readonly string[], name: string, recording?: TestCaseRecording | null, options?: CreateBlockOptions) => Promise<string | null>;
  /** Add a block step to a draft test case at a position. */
  insertInto: (testCaseId: string, blockId: string, atIndex: number) => Promise<boolean>;
  rename: (id: string, name: string) => Promise<boolean>;
  /** Replace a block's steps. Every test case that uses the block runs the new steps from now on. */
  saveSteps: (id: string, steps: readonly TestCaseStep[]) => Promise<boolean>;
  /** Delete a block no test case uses. A used block is kept and `error` names who uses it. */
  remove: (id: string, testCases: readonly TestCase[]) => Promise<boolean>;
  /** Make the locator that healed one of the block's steps its selected one, for every test case that uses the block. */
  acceptHeal: (id: string, actionId: string, candidateId: string) => Promise<boolean>;
  reset: () => void;
}

const byName = (list: readonly ReusableBlock[]) => [...list].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** Blocks a spec can be built from now: a block whose recording is still a file in the workspace is not ready. */
export function readyBlocks(blocks: readonly ReusableBlock[]): ReusableBlock[] {
  return blocks.filter((b) => !b.recordingPath);
}

/** Why this person cannot change a shared block that authorized tests run, or null. */
function refusal(block: ReusableBlock): string | null {
  const target = shareTarget();
  if (!target || block.workspaceId !== target.workspaceId || canReview(target.role)) return null;
  if (block.createdBy && block.createdBy !== target.userId) {
    return 'Only the person who made this block, or a reviewer, admin or owner, can change it.';
  }
  const authorized = useTestCaseStore.getState().testCases.some((t) => t.status === 'approved' && t.steps.some((s) => s.blockId === block.id));
  return authorized ? 'Authorized test cases run this block. Only a reviewer, admin or owner can change it.' : null;
}

/** "Used in 2 test cases: Checkout, Refund". */
export function usedInSentence(users: readonly Pick<TestCase, 'title'>[]): string {
  const names = users.map((t) => t.title || 'Untitled test case');
  return `Used in ${users.length} ${users.length === 1 ? 'test case' : 'test cases'}${names.length ? `: ${names.join(', ')}` : ''}.`;
}

async function recordingOf(tc: TestCase, given?: TestCaseRecording | null): Promise<TestCaseRecording | undefined> {
  if (tc.recording) return tc.recording;
  if (given) return given;
  const run = await db.sessionRuns.get(tc.sessionId);
  return run ? snapshotRecording(run.session, run.actions, run.checkpoints) : undefined;
}

export const useBlockStore = create<BlockState>((set, get) => {
  const find = (id: string) => get().blocks.find((b) => b.id === id);
  const fail = (error: string) => {
    set({ error });
    return false;
  };
  // A block changed while a workspace is open is shared with it.
  const keep = async (changed: ReusableBlock) => {
    const block = tagForWorkspace(changed);
    await repository.put(block);
    set((state) => ({ blocks: byName([...state.blocks.filter((b) => b.id !== block.id), block]), error: null }));
    return block;
  };
  const commit = async (changed: ReusableBlock) => {
    await shareBlock(await keep(changed));
  };

  return {
    blocks: [],
    error: null,

    load: async () => {
      set({ blocks: byName((await repository.list()).filter(visibleHere)), error: null });
    },

    saveAsBlock: async (testCaseId, stepIds, name, given, options) => {
      const tc = useTestCaseStore.getState().testCases.find((t) => t.id === testCaseId);
      if (!tc) return null;
      const recording = await recordingOf(tc, given);
      const id = `block-${crypto.randomUUID()}`;
      const result = createBlockFromSteps(recording ? { ...tc, recording } : tc, stepIds, name, Date.now(), id, options);
      const surface = () => {
        set({ error: useTestCaseStore.getState().error?.message ?? null });
        return null;
      };
      // The edit rules (locked, someone else's) come first; a bad selection is shown on the card the same way.
      if ('error' in result) return (await useTestCaseStore.getState().applyEdit(testCaseId, () => result), surface());
      // The block is stored before the test case points at it, so the step never shows as a missing block.
      const target = shareTarget();
      const block = await keep({ ...result.block, ...(target ? { createdBy: target.userId } : {}) });
      if (!(await useTestCaseStore.getState().applyEdit(testCaseId, () => result.testCase))) {
        await repository.remove(id);
        set((state) => ({ blocks: state.blocks.filter((b) => b.id !== id) }));
        return surface();
      }
      await shareBlock(block);
      return id;
    },

    insertInto: async (testCaseId, blockId, atIndex) => {
      const block = find(blockId);
      if (!block) return fail('That block is no longer here.');
      return useTestCaseStore.getState().applyEdit(testCaseId, (tc) => insertBlockStep(tc, block, atIndex));
    },

    rename: async (id, name) => {
      const block = find(id);
      if (!block) return false;
      const refused = refusal(block);
      if (refused) return fail(refused);
      const next = renameBlock(block, name, Date.now());
      if ('error' in next) return fail(next.error);
      await commit(next);
      return true;
    },

    saveSteps: async (id, steps) => {
      const block = find(id);
      if (!block) return false;
      const refused = refusal(block);
      if (refused) return fail(refused);
      const next = setBlockSteps(block, steps, Date.now());
      if ('error' in next) return fail(next.error);
      await commit(next);
      return true;
    },

    acceptHeal: async (id, actionId, candidateId) => {
      const block = find(id);
      const recording = block && healRecording(block.recording, actionId, candidateId);
      if (!block || !recording) return fail('This step or its locator is no longer in the block.');
      const refused = refusal(block);
      if (refused) throw new Error(refused);
      await commit({ ...block, recording, updatedAt: Date.now() });
      return true;
    },

    remove: async (id, testCases) => {
      const block = find(id);
      if (!block) return false;
      const refused = refusal(block);
      if (refused) return fail(refused);
      const users = blockUsage([block], testCases).get(id) ?? [];
      if (users.length > 0) return fail(`"${block.name}" cannot be deleted. ${usedInSentence(users)} Remove it from them first.`);
      await repository.remove(id);
      set((state) => ({ blocks: state.blocks.filter((b) => b.id !== id), error: null }));
      await shareBlock(block, true);
      return true;
    },

    reset: () => set({ blocks: [], error: null }),
  };
});
