import { describe, expect, it, vi } from 'vitest';
import type { HealedLocator } from '../../../regression/types';
import type { TestCase } from '../../../testcase/types';
import { acceptHealPreferringLibrary } from '../healAcceptor';

const heal: HealedLocator = { actionId: 'a1', candidateId: 'c2', selector: '#x' };
const tc = { id: 'tc1' } as TestCase;

describe('acceptHealPreferringLibrary', () => {
  it('updates the shared element and leaves the test case alone when the step is linked', async () => {
    const library = { acceptHeal: vi.fn(async () => true) };
    const fallback = vi.fn(async () => {});
    await acceptHealPreferringLibrary(library, fallback)(heal, tc);
    expect(library.acceptHeal).toHaveBeenCalledWith(tc, 'a1', 'c2');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('heals the test case itself when the step is not linked', async () => {
    const fallback = vi.fn(async () => {});
    await acceptHealPreferringLibrary({ acceptHeal: async () => false }, fallback)(heal, tc);
    expect(fallback).toHaveBeenCalledWith(heal, tc);
  });
});
