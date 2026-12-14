import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type SharedChange } from '../../backend/shareTarget';
import { authorized, click, fragilePlan } from '../../elements/__tests__/fixtures';
import { memoryElementRepository } from '../../elements/repository';
import { clearAllDatabases, db } from '../../storage/db';
import type { TestCase } from '../../testcase/types';
import { createElementStore, useElementStore } from '../useElementStore';
import { useManualStore } from '../useManualStore';
import { useSuiteStore } from '../useSuiteStore';
import { useTestCaseStore } from '../useTestCaseStore';

const queued: SharedChange[] = [];
const target = { workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u1', userName: 'Asha', role: 'tester' as const, allowSelfApproval: false, approvalsRequired: 1, attachRecording: true };

beforeEach(async () => {
  queued.length = 0;
  await db.open();
  await clearAllDatabases();
  localStorage.clear();
  useTestCaseStore.getState().reset();
  useSuiteStore.getState().reset();
  useManualStore.getState().reset();
});
afterEach(() => setShareTarget(null, null));

const elementIds = (tc: TestCase | undefined) => tc?.recording?.actions.map((a) => a.elementId);

describe('element store (in memory)', () => {
  it('links authorized test cases once, saves both, and skips drafts and fragile steps', async () => {
    const repo = memoryElementRepository();
    const store = createElementStore(repo, () => 7);
    const draft = { ...authorized('d', [click('d')]), status: 'draft' as const };
    const fragile = authorized('f', [click('f', { locator: fragilePlan() })]);
    const changed = await store.getState().link([authorized('t1', [click('t1')]), authorized('t2', [click('t2')]), draft, fragile]);
    expect(changed.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(store.getState().elements).toHaveLength(1);
    expect(store.getState().elements[0]).toMatchObject({ name: 'Sign in button', updatedAt: 7 });
    expect([...repo.testCases.keys()]).toEqual(['t1', 't2']);
    // Again: nothing to do.
    expect(await store.getState().link(changed)).toEqual([]);
  });

  it('renames, changes the locator candidate and accepts a heal; refuses what it cannot do', async () => {
    const store = createElementStore(memoryElementRepository(), () => 9);
    const [tc] = await store.getState().link([authorized('t1', [click('t1')])]);
    const id = store.getState().elements[0]!.id;
    expect(await store.getState().rename(id, ' Login button ')).toBe(true);
    expect(store.getState().elements[0]!.name).toBe('Login button');
    expect(await store.getState().rename(id, '  ')).toBe(false);
    expect(store.getState().error).toBe('Give the element a name.');
    expect(await store.getState().chooseCandidate(id, 'candidate-1')).toBe(true);
    expect(store.getState().elements[0]!.selector).toBe('role=button[name="Sign in"]');
    expect(await store.getState().chooseCandidate(id, 'nope')).toBe(false);
    expect(await store.getState().acceptHeal(tc!, 't1-a1', 'candidate-0')).toBe(true);
    expect(store.getState().elements[0]!.selector).toBe('testId="login"');
    expect(await store.getState().acceptHeal(authorized('x', [click('x')]), 'x-a1', 'candidate-0')).toBe(false);
  });

  it('does not let a tester change a shared element', async () => {
    setShareTarget({ ...target, role: 'tester' }, async (entry) => {
      queued.push(entry);
    });
    const store = createElementStore(memoryElementRepository());
    const [tc] = await store.getState().link([authorized('t1', [click('t1')], [], { workspaceId: 'w1' })]);
    const id = store.getState().elements[0]!.id;
    expect(await store.getState().rename(id, 'Login')).toBe(false);
    expect(store.getState().error).toMatch(/Only a reviewer/);
    await expect(store.getState().acceptHeal(tc!, 't1-a1', 'candidate-1')).rejects.toThrow(/Only a reviewer/);
    expect(queued.map((e) => e.op)).toEqual(['add']);
  });

  it('shares new elements with add and edits with upsert, for the open workspace only', async () => {
    setShareTarget({ ...target, role: 'reviewer' }, async (entry) => {
      queued.push(entry);
    });
    const store = createElementStore(memoryElementRepository());
    await store.getState().link([authorized('local', [click('local')])]);
    expect(queued).toEqual([]);
    await store.getState().link([authorized('t1', [click('t1')], [], { workspaceId: 'w1' })]);
    expect(queued).toEqual([expect.objectContaining({ table: 'shared_elements', op: 'add', payload: [expect.objectContaining({ workspaceId: 'w1' })] })]);
    const shared = store.getState().elements.find((e) => e.workspaceId === 'w1')!;
    await store.getState().rename(shared.id, 'Login');
    expect(queued[1]).toMatchObject({ table: 'shared_elements', key: shared.id, op: 'upsert', payload: { name: 'Login' } });
    // Another workspace's test cases are not linked here.
    expect(await store.getState().link([authorized('o', [click('o')], [], { workspaceId: 'w2' })])).toEqual([]);
  });
});

describe('auto-linking from the test case store', () => {
  it('links a test case when it is authorized, and stores the link', async () => {
    const submitted: TestCase = { ...authorized('t1', [click('t1')]), status: 'submitted', submittedBy: 'Asha', reviewerChecked: true };
    await db.testCases.put(submitted);
    await useTestCaseStore.getState().loadAll();
    expect(await db.elements.count()).toBe(0);
    expect(await useTestCaseStore.getState().decide('t1', 'Rita', 'approved', '', submitted.recording)).toBe(true);
    const id = (await db.elements.toArray())[0]!.id;
    expect(elementIds(useTestCaseStore.getState().testCases.find((t) => t.id === 't1'))).toEqual([id]);
    expect(elementIds(await db.testCases.get('t1'))).toEqual([id]);
    expect(useElementStore.getState().elements.map((e) => e.id)).toEqual([id]);
  });

  it('backfills test cases authorized before the library existed, once', async () => {
    await db.testCases.bulkPut([authorized('t1', [click('t1')]), authorized('t2', [click('t2')])]);
    await useTestCaseStore.getState().loadAll();
    const [element] = await db.elements.toArray();
    expect(await db.elements.count()).toBe(1);
    expect(useTestCaseStore.getState().testCases.map(elementIds)).toEqual([[element!.id], [element!.id]]);
    await useTestCaseStore.getState().loadAll();
    expect(await db.elements.count()).toBe(1);
  });
});
