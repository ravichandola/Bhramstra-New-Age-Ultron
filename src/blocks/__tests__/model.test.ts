import { describe, expect, it } from 'vitest';
import { blockStepLabel, blockUsage, cleanBlockName, createBlockFromSteps, insertBlockStep, missingBlockSteps, renameBlock, routeBefore, setBlockSteps } from '../model';
import type { ReusableBlock } from '../types';
import { act, approved, session, shopJourney } from './fixtures';

const ids = (steps: { id: string }[]) => steps.map((s) => s.id);
const created = (result: ReturnType<typeof createBlockFromSteps>) => {
  if ('error' in result) throw new Error(result.error);
  return result;
};

describe('createBlockFromSteps', () => {
  it('moves a run of steps into a block and leaves one block step in their place', () => {
    const { testCase: tc, actions } = shopJourney();
    const picked = tc.steps.slice(0, 5).map((s) => s.id);
    const { block, testCase } = created(createBlockFromSteps(tc, picked, '  Sign   in ', 42, 'blk-1'));

    expect(block).toMatchObject({ id: 'blk-1', name: 'Sign in', updatedAt: 42 });
    expect(block.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5]);
    expect(block.steps.map((s) => s.actionId)).toEqual(actions.slice(0, 5).map((a) => a.id));
    expect(block.recording.actions.map((a) => a.id)).toEqual(actions.slice(0, 5).map((a) => a.id));
    // The checkpoint of the greeting check travels with it.
    expect(block.recording.checkpoints.map((c) => c.id)).toEqual(['rec-cp']);
    expect(block.recording.session.entryRoute).toBe('/login');

    expect(testCase.steps).toHaveLength(2);
    expect(testCase.steps[0]).toMatchObject({ blockId: 'blk-1', step: 1, action: 'Run block "Sign in"', included: true, edited: true, assertion: null });
    expect(testCase.steps[0]!.actionId).toBeUndefined();
    expect(testCase.steps[0]!.expected).toBe('The 5 steps of "Sign in" pass as reviewed in the block.');
    expect(testCase.steps[1]).toMatchObject({ actionId: 'rec-cart', step: 2 });
    // The moved actions leave the test case's recording; the cart click stays.
    expect(testCase.recording!.actions.map((a) => a.id)).toEqual(['rec-cart']);
    expect(testCase.recording!.checkpoints).toEqual([]);
  });

  it('does not change its input', () => {
    const { testCase: tc } = shopJourney();
    const before = structuredClone(tc);
    created(createBlockFromSteps(tc, [tc.steps[0]!.id], 'Email', 1, 'b'));
    expect(tc).toEqual(before);
  });

  it('starts the block on the page its first step ran on', () => {
    const { testCase: tc } = shopJourney();
    // The cart click happens after landing on /home.
    const { block } = created(createBlockFromSteps(tc, [tc.steps[5]!.id], 'Open cart', 1, 'b'));
    expect(block.recording.session.entryRoute).toBe('/home');
    expect(routeBefore(tc.recording!, 'rec-email')).toBe('/login');
  });

  it('keeps an action in the test case when another step still points at it', () => {
    const { testCase: tc } = shopJourney();
    const extra = { ...tc.steps[0]!, id: 'again', step: 7 };
    const withRepeat = { ...tc, steps: [...tc.steps, extra] };
    const { testCase } = created(createBlockFromSteps(withRepeat, ids(tc.steps.slice(0, 2)), 'Credentials', 1, 'b'));
    expect(testCase.recording!.actions.map((a) => a.id)).toContain('rec-email');
    expect(testCase.recording!.actions.map((a) => a.id)).not.toContain('rec-pass');
  });

  it('refuses steps with a gap, removed steps, block steps, an empty selection and an empty name', () => {
    const { testCase: tc } = shopJourney();
    const err = (r: ReturnType<typeof createBlockFromSteps>) => ('error' in r ? r.error : null);
    expect(err(createBlockFromSteps(tc, [tc.steps[0]!.id, tc.steps[2]!.id], 'X', 1, 'b'))).toBe('Select steps that follow each other, with no gap.');
    expect(err(createBlockFromSteps(tc, [], 'X', 1, 'b'))).toBe('Select the steps to save as a block.');
    expect(err(createBlockFromSteps(tc, ['nope'], 'X', 1, 'b'))).toBe('Select the steps to save as a block.');
    expect(err(createBlockFromSteps(tc, [tc.steps[0]!.id, 'nope'], 'X', 1, 'b'))).toBe('Some selected steps are no longer in this test case.');
    expect(err(createBlockFromSteps(tc, [tc.steps[0]!.id], '   ', 1, 'b'))).toBe('Give the block a name, such as "Sign in".');
    const removed = { ...tc, steps: tc.steps.map((s, i) => (i === 1 ? { ...s, included: false } : s)) };
    expect(err(createBlockFromSteps(removed, ids(tc.steps.slice(0, 3)), 'X', 1, 'b'))).toMatch(/Removed steps/);
    const { testCase: withBlock } = created(createBlockFromSteps(tc, [tc.steps[0]!.id], 'Email', 1, 'b'));
    expect(err(createBlockFromSteps(withBlock, ids(withBlock.steps.slice(0, 2)), 'X', 1, 'c'))).toMatch(/cannot contain another block/);
    expect(err(createBlockFromSteps({ ...tc, recording: undefined }, [tc.steps[0]!.id], 'X', 1, 'b'))).toMatch(/no recording/);
  });

  it('keeps a manual step added during review inside the block', () => {
    const { testCase: tc } = shopJourney();
    const manual = { ...tc.steps[0]!, id: 'manual', actionId: undefined, action: 'Check the cookie banner', step: 2 };
    const withManual = { ...tc, steps: [tc.steps[0]!, manual, ...tc.steps.slice(1)] };
    const { block } = created(createBlockFromSteps(withManual, ['tcs-rec-email', 'manual', 'tcs-rec-pass'], 'X', 1, 'b'));
    expect(block.steps.map((s) => s.id)).toEqual(['tcs-rec-email', 'manual', 'tcs-rec-pass']);
    expect(block.recording.actions.map((a) => a.id)).toEqual(['rec-email', 'rec-pass']);
  });
});

describe('createBlockFromSteps with data rows', () => {
  const withRows = () => {
    const { testCase: tc } = shopJourney();
    const row = (id: string, over: Partial<NonNullable<typeof tc.dataSets>[number]> = {}) => ({ id, name: id, enabled: true, values: {}, ...over });
    const dataSets = [
      row('typed', { values: { 'rec-email': 'a@b.co', 'rec-cart': 'two' } }),
      row('negative', { values: { 'rec-pass': 'bad' }, outcome: { stepId: tc.steps[1]!.id, assertion: 'visible' as const, value: '', stopAfter: true } }),
      row('other', { values: { 'rec-cart': 'three' } }),
    ];
    return { tc: { ...tc, dataSets }, picked: ids(tc.steps.slice(0, 2)) };
  };

  it('still refuses by default, naming the rows', () => {
    const { tc, picked } = withRows();
    const result = createBlockFromSteps(tc, picked, 'Sign in', 1, 'b');
    expect('error' in result && result.error).toMatch(/typed, negative/);
    expect('error' in result && result.rows).toEqual(['typed', 'negative']);
  });

  it('with releaseRows, drops the values and switches off rows that ended in the block, and keeps the rest', () => {
    const { tc, picked } = withRows();
    const { block, testCase } = created(createBlockFromSteps(tc, picked, 'Sign in', 1, 'b', { releaseRows: true }));
    expect(block.steps).toHaveLength(2);
    const [typed, negative, other] = testCase.dataSets!;
    expect(typed!.values).toEqual({ 'rec-cart': 'two' });
    expect(typed!.enabled).toBe(true);
    expect(negative!.values).toEqual({});
    expect(negative!.outcome).toBeUndefined();
    expect(negative!.enabled).toBe(false);
    expect(other).toEqual(tc.dataSets![2]);
    // No row value is left keyed by an action that moved into the block.
    const left = new Set(testCase.recording!.actions.map((a) => a.id));
    expect(testCase.dataSets!.flatMap((r) => Object.keys(r.values)).filter((id) => !left.has(id))).toEqual([]);
  });

  it('keeps the outcome and the switch of a row whose values leave but whose outcome step stays', () => {
    const { tc, picked } = withRows();
    const late = { stepId: tc.steps[5]!.id, assertion: 'visible' as const, value: '', stopAfter: false };
    const mixed = { ...tc, dataSets: [{ id: 'mixed', name: 'mixed', enabled: true, values: { 'rec-email': 'a@b.co' }, outcome: late }] };
    const { testCase } = created(createBlockFromSteps(mixed, picked, 'Sign in', 1, 'b', { releaseRows: true }));
    expect(testCase.dataSets![0]).toMatchObject({ enabled: true, values: {}, outcome: late });
  });

  it('leaves the test case untouched when releaseRows is set but no row depends on the steps', () => {
    const { testCase: tc } = shopJourney();
    const plain = { ...tc, dataSets: [{ id: 'r', name: 'r', enabled: true, values: { 'rec-cart': 'x' } }] };
    const { testCase } = created(createBlockFromSteps(plain, ids(tc.steps.slice(0, 2)), 'Sign in', 1, 'b', { releaseRows: true }));
    expect(testCase.dataSets).toEqual(plain.dataSets);
  });
});

describe('insertBlockStep', () => {
  const block = { id: 'blk', name: 'Sign in', steps: shopJourney().testCase.steps.slice(0, 3) };

  it('adds a block step at the position and renumbers', () => {
    const { testCase: tc } = shopJourney();
    const next = insertBlockStep(tc, block, 2);
    expect(next.steps).toHaveLength(tc.steps.length + 1);
    expect(next.steps[2]).toMatchObject({ blockId: 'blk', step: 3, action: 'Run block "Sign in"' });
    expect(next.steps.map((s) => s.step)).toEqual(next.steps.map((_, i) => i + 1));
    expect(tc.steps).toHaveLength(6);
  });

  it('clamps the position and gives each use its own step id', () => {
    const { testCase: tc } = shopJourney();
    const twice = insertBlockStep(insertBlockStep(tc, block, -4), block, 99);
    expect(twice.steps[0]!.blockId).toBe('blk');
    expect(twice.steps.at(-1)!.blockId).toBe('blk');
    expect(twice.steps[0]!.id).not.toBe(twice.steps.at(-1)!.id);
  });
});

describe('blockUsage and helpers', () => {
  it('lists the test cases that use each block, once each', () => {
    const { testCase: tc } = shopJourney();
    const b1 = { id: 'b1', name: 'Sign in', steps: tc.steps.slice(0, 2) };
    const b2 = { id: 'b2', name: 'Cart', steps: tc.steps.slice(0, 1) };
    const a = insertBlockStep(insertBlockStep({ ...tc, id: 'a' }, b1, 0), b1, 3);
    const b = insertBlockStep({ ...tc, id: 'b' }, b1, 0);
    const c = { ...tc, id: 'c' };
    const usage = blockUsage([b1, b2], [a, b, c]);
    expect(usage.get('b1')!.map((t) => t.id)).toEqual(['a', 'b']);
    expect(usage.get('b2')).toEqual([]);
    expect(missingBlockSteps(a, [b2]).map((s) => s.blockId)).toEqual(['b1', 'b1']);
    expect(missingBlockSteps(a, [b1])).toEqual([]);
  });

  it('renames, edits steps and keeps at least one', () => {
    const s = session('x');
    const tc = approved(s, [act('x', { id: 'x1', kind: 'click', label: 'Go' })]);
    const block: ReusableBlock = { id: 'b', name: 'Old', steps: tc.steps, recording: tc.recording!, updatedAt: 1 };
    expect(renameBlock(block, '  New name ', 5)).toMatchObject({ name: 'New name', updatedAt: 5 });
    expect(renameBlock(block, ' ', 5)).toEqual({ error: 'Give the block a name, such as "Sign in".' });
    expect(setBlockSteps(block, tc.steps.map((x) => ({ ...x, included: false })), 6)).toEqual({ error: 'Keep at least one step in the block.' });
    expect(setBlockSteps(block, [{ ...tc.steps[0]!, expected: 'Done' }], 6)).toMatchObject({ updatedAt: 6, steps: [{ expected: 'Done', step: 1 }] });
    expect(blockStepLabel(block)).toBe('Old · 1 step');
    expect(cleanBlockName('x'.repeat(300))).toHaveLength(120);
  });
});

describe('stepsAsUsed with a table check', () => {
  it('keeps the table details of a library step', async () => {
    const { stepsAsUsed } = await import('../model');
    const table = { version: 1, source: 'native', columns: [], scope: 'all', check: { type: 'rowCount', cmp: 'eq', value: 1 } } as any;
    const base = { id: 's', step: 1, action: 'a', expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false } as any;
    const [out] = stepsAsUsed([base], { ...base, blockId: 'lib-x', ownCheck: true, assertion: 'table', assertValue: 'Row count is 1', target: '#g', table });
    expect(out).toMatchObject({ assertion: 'table', table });
  });
});
