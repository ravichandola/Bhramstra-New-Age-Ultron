import { describe, expect, it, vi } from 'vitest';
import type { ReusableBlock } from '../../../blocks/types';
import type { HealedLocator } from '../../../regression/types';
import type { TestCase } from '../../../testcase/types';
import { routeHeal, type HealTargets } from '../healAcceptor';

const heal = (actionId: string): HealedLocator => ({ actionId, candidateId: 'c2', selector: '#x' });
const block = { id: 'blk-1', recording: { actions: [] } } as unknown as ReusableBlock;
const tc = { id: 'tc1', steps: [{ id: 'step-9', blockId: 'blk-1' }], recording: { actions: [] } } as unknown as TestCase;

function targets(over: Partial<HealTargets> = {}): HealTargets {
  return {
    element: vi.fn(async () => false),
    block: vi.fn(async () => false),
    blocks: () => [block],
    testCase: vi.fn(async () => {}),
    ...over,
  };
}

describe('routeHeal', () => {
  it('updates the shared element and nothing else when the step is linked', async () => {
    const t = targets({ element: vi.fn(async () => true) });
    await routeHeal(t)(heal('a1'), tc);
    expect(t.element).toHaveBeenCalledWith(tc, 'a1', 'c2');
    expect(t.testCase).not.toHaveBeenCalled();
  });

  it('heals the test case itself when the step is not shared', async () => {
    const t = targets();
    await routeHeal(t)(heal('a1'), tc);
    expect(t.testCase).toHaveBeenCalledWith(heal('a1'), tc);
  });

  it('heals the block, under the step id it was recorded with, when the step was inlined from one', async () => {
    const t = targets({ block: vi.fn(async () => true) });
    await routeHeal(t)(heal('a1~step-9'), tc);
    expect(t.element).toHaveBeenCalledWith(expect.objectContaining({ recording: block.recording }), 'a1', 'c2');
    expect(t.block).toHaveBeenCalledWith('blk-1', 'a1', 'c2');
    expect(t.testCase).not.toHaveBeenCalled();
  });

  it('prefers the element a block step is linked to over the block', async () => {
    const t = targets({ element: vi.fn(async () => true) });
    await routeHeal(t)(heal('a1~step-9'), tc);
    expect(t.block).not.toHaveBeenCalled();
  });

  it('says so when the block is gone, instead of healing the wrong recording', async () => {
    await expect(routeHeal(targets({ blocks: () => [] }))(heal('a1~step-9'), tc)).rejects.toThrow(/no longer/);
  });
});
