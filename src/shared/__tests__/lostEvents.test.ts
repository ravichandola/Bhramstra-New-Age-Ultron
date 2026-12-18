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
  it('counts each lost step, shows the badge, and hands the count over once', async () => {
    const { lost, badge } = make();
    await Promise.all([lost.record(), lost.record(), lost.record()]);
    expect(badge.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(await lost.take()).toBe(3);
    expect(badge.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    expect(await lost.take()).toBe(0);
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
