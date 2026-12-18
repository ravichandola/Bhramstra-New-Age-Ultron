import { describe, expect, it, vi } from 'vitest';
import { createLostEvents, lostStepsReason } from '../lostEvents';

const make = (failSet = false) => {
  const data: Record<string, unknown> = {};
  const badge = { setBadgeText: vi.fn().mockResolvedValue(undefined) };
  const storage = {
    get: async (k: string) => ({ [k]: data[k] }),
    set: async (o: Record<string, unknown>) => { if (failSet) throw new Error('full'); Object.assign(data, o); },
  };
  return { lost: createLostEvents(storage, badge), badge };
};

describe('lost steps', () => {
  it('counts each lost step, shows the badge, and forgets only what was acknowledged', async () => {
    const { lost, badge } = make();
    await Promise.all([lost.record(), lost.record(), lost.record()]);
    expect(badge.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    // Looking does not forget: only an acknowledged count goes away, and the badge stays until none is left.
    expect(await lost.peek()).toBe(3);
    expect(await lost.peek()).toBe(3);
    await lost.acknowledge(2);
    expect(await lost.peek()).toBe(1);
    expect(badge.setBadgeText).not.toHaveBeenCalledWith({ text: '' });
    await lost.acknowledge(1);
    expect(await lost.peek()).toBe(0);
    expect(badge.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });

  it('still shows the badge when even the counter cannot be written, and never throws', async () => {
    const { lost, badge } = make(true);
    await expect(lost.record()).resolves.toBeUndefined();
    expect(badge.setBadgeText).toHaveBeenCalledWith({ text: '!' });
  });

  it('words the gap', () => {
    expect(lostStepsReason(1)).toBe('1 step could not be saved');
    expect(lostStepsReason(12)).toBe('12 steps could not be saved');
  });
});
