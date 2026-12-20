import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type SharedChange } from '../../backend/shareTarget';
import { dexieBlockRepository, memoryBlockRepository } from '../../blocks/repository';
import { shopJourney } from '../../blocks/__tests__/fixtures';
import { clearAllDatabases, db } from '../../storage/db';
import type { TestCase } from '../../testcase/types';
import { readyBlocks, setBlockRepository, useBlockStore, usedInSentence } from '../useBlockStore';
import { useTestCaseStore } from '../useTestCaseStore';

const draft = (id: string, over: Partial<TestCase> = {}): TestCase => {
  const { testCase } = shopJourney(id);
  return { ...testCase, id, title: `${id} journey`, status: 'draft', reviewer: undefined, decidedAt: undefined, ...over };
};

async function setup(cases: TestCase[]) {
  await db.open();
  await clearAllDatabases();
  await db.testCases.bulkPut(cases);
  useTestCaseStore.setState({ testCases: cases, error: null });
  useBlockStore.getState().reset();
  await useBlockStore.getState().load();
}

afterEach(() => {
  setBlockRepository(dexieBlockRepository);
  setShareTarget(null, null);
});

describe('block store', () => {
  beforeEach(async () => {
    await setup([draft('a'), draft('b'), draft('done', { status: 'approved' })]);
  });

  it('saves a run of steps as a block and puts one block step in the test case', async () => {
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const id = await useBlockStore.getState().saveAsBlock('a', tc.steps.slice(0, 5).map((s) => s.id), 'Sign in');
    expect(id).toMatch(/^block-/);
    expect(useBlockStore.getState().blocks.map((b) => b.name)).toEqual(['Sign in']);
    expect((await db.blocks.get(id!))?.steps).toHaveLength(5);
    const after = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    expect(after.steps.map((s) => s.blockId ?? s.actionId)).toEqual([id, 'a-cart']);
    expect((await db.testCases.get('a'))?.steps[0]?.blockId).toBe(id);
  });

  it('uses the live recording for a draft that has none stored yet', async () => {
    const { testCase } = shopJourney('live');
    await setup([{ ...testCase, status: 'draft', recording: undefined }]);
    const id = await useBlockStore.getState().saveAsBlock('live', [testCase.steps[0]!.id], 'Email', testCase.recording);
    expect(useBlockStore.getState().blocks.find((b) => b.id === id)?.recording.actions.map((a) => a.id)).toEqual(['live-email']);
  });

  it('follows the test case edit rules: an authorized test case is locked', async () => {
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'done')!;
    expect(await useBlockStore.getState().saveAsBlock('done', [tc.steps[0]!.id], 'X')).toBeNull();
    expect(useBlockStore.getState().error).toBe('This test case is locked. Reopen it to edit.');
    expect(useBlockStore.getState().blocks).toEqual([]);
  });

  it('shows why a selection cannot become a block', async () => {
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    expect(await useBlockStore.getState().saveAsBlock('a', [tc.steps[0]!.id, tc.steps[2]!.id], 'X')).toBeNull();
    expect(useBlockStore.getState().error).toBe('Select steps that follow each other, with no gap.');
    expect(useTestCaseStore.getState().error).toEqual({ id: 'a', message: 'Select steps that follow each other, with no gap.' });
  });

  it('refuses steps that data rows depend on unless the rows may let go, then clears them', async () => {
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const dataSets = [{ id: 'r1', name: 'Other email', enabled: true, values: { 'a-email': 'x@y.co' } }];
    await useTestCaseStore.getState().applyEdit('a', (t) => ({ ...t, dataSets }));
    const picked = [tc.steps[0]!.id];
    expect(await useBlockStore.getState().saveAsBlock('a', picked, 'Email')).toBeNull();
    expect(useBlockStore.getState().error).toMatch(/Other email/);
    expect(useBlockStore.getState().blocks).toEqual([]);

    expect(await useBlockStore.getState().saveAsBlock('a', picked, 'Email', undefined, { releaseRows: true })).not.toBeNull();
    expect(useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!.dataSets![0]!.values).toEqual({});
  });

  it('inserts, renames and edits a block; deleting is refused while a test case uses it', async () => {
    const tcA = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const id = (await useBlockStore.getState().saveAsBlock('a', [tcA.steps[0]!.id], 'Email'))!;
    expect(await useBlockStore.getState().insertInto('b', id, 1)).toBe(true);
    expect(useTestCaseStore.getState().testCases.find((t) => t.id === 'b')!.steps[1]!.blockId).toBe(id);

    expect(await useBlockStore.getState().rename(id, '  Type email ')).toBe(true);
    expect((await db.blocks.get(id))?.name).toBe('Type email');
    expect(await useBlockStore.getState().rename(id, ' ')).toBe(false);

    const block = useBlockStore.getState().blocks[0]!;
    expect(await useBlockStore.getState().saveSteps(id, [{ ...block.steps[0]!, expected: 'Email accepted' }])).toBe(true);
    expect((await db.blocks.get(id))?.steps[0]?.expected).toBe('Email accepted');

    const cases = useTestCaseStore.getState().testCases;
    expect(await useBlockStore.getState().remove(id, cases)).toBe(false);
    expect(useBlockStore.getState().error).toBe('"Type email" cannot be deleted. Used in 2 test cases: a journey, b journey. Remove it from them first.');
    expect(await db.blocks.get(id)).toBeDefined();

    expect(await useBlockStore.getState().remove(id, [])).toBe(true);
    expect(await db.blocks.get(id)).toBeUndefined();
    expect(useBlockStore.getState().blocks).toEqual([]);
  });

  it('keeps blocks wherever the repository says', async () => {
    const memory = memoryBlockRepository();
    setBlockRepository(memory);
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const id = await useBlockStore.getState().saveAsBlock('a', [tc.steps[0]!.id], 'Email');
    expect((await memory.list()).map((b) => b.id)).toEqual([id]);
    expect(await db.blocks.count()).toBe(0);
  });

  it('shares a block made while a workspace is open, and its delete', async () => {
    const queued: SharedChange[] = [];
    setShareTarget({ workspaceId: 'w1', workspaceName: 'Acme', userId: 'u1', userName: 'Asha', role: 'tester', allowSelfApproval: false, approvalsRequired: 1, attachRecording: true }, async (entry) => {
      queued.push(entry);
    });
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const id = (await useBlockStore.getState().saveAsBlock('a', [tc.steps[0]!.id], 'Email'))!;
    expect(queued).toEqual([expect.objectContaining({ table: 'reusable_blocks', key: id, workspaceId: 'w1', op: 'upsert' })]);
    expect((await db.blocks.get(id))?.workspaceId).toBe('w1');
    await useBlockStore.getState().remove(id, []);
    expect(queued[1]).toMatchObject({ table: 'reusable_blocks', key: id, op: 'tombstone' });
  });

  it('lets a tester edit their own unapproved block, not a teammate block or one in an approved test', async () => {
    const queued: SharedChange[] = [];
    const tester = (userId: string, role: 'tester' | 'reviewer' = 'tester') => ({
      workspaceId: 'w1',
      workspaceName: 'Acme',
      userId,
      userName: userId,
      role,
      allowSelfApproval: false,
      approvalsRequired: 1,
      attachRecording: true,
    });
    setShareTarget(tester('u1'), async (entry) => {
      queued.push(entry);
    });
    const tc = useTestCaseStore.getState().testCases.find((t) => t.id === 'a')!;
    const id = (await useBlockStore.getState().saveAsBlock('a', [tc.steps[0]!.id], 'Email'))!;
    expect((await db.blocks.get(id))?.createdBy).toBe('u1');

    // Another tester cannot rename or delete u1's block.
    setShareTarget(tester('u2'), async (entry) => {
      queued.push(entry);
    });
    expect(await useBlockStore.getState().rename(id, 'Hacked')).toBe(false);
    expect(useBlockStore.getState().error).toMatch(/Only the person who made this block/);
    expect(await useBlockStore.getState().remove(id, [])).toBe(false);

    // A reviewer can rename u1's block.
    setShareTarget(tester('u2', 'reviewer'), async (entry) => {
      queued.push(entry);
    });
    expect(await useBlockStore.getState().rename(id, 'Email step')).toBe(true);

    // Once an approved test case uses the block, even u1 (tester) cannot change it.
    await useTestCaseStore.setState((s) => ({
      testCases: s.testCases.map((t) => (t.id === 'a' ? { ...t, status: 'approved' as const } : t)),
    }));
    setShareTarget(tester('u1'), async (entry) => {
      queued.push(entry);
    });
    expect(await useBlockStore.getState().rename(id, 'Changed')).toBe(false);
    expect(useBlockStore.getState().error).toMatch(/Authorized test cases run this block/);
  });

  it('helpers: ready blocks and the used-in sentence', () => {
    expect(usedInSentence([{ title: 'Checkout' }])).toBe('Used in 1 test case: Checkout.');
    expect(usedInSentence([])).toBe('Used in 0 test cases.');
    const block = { id: 'x', name: 'X', steps: [], recording: shopJourney().testCase.recording!, updatedAt: 1 };
    expect(readyBlocks([block, { ...block, id: 'y', recordingPath: 'w/blocks/y.json' }]).map((b) => b.id)).toEqual(['x']);
  });
});
