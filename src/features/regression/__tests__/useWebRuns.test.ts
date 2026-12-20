import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_VISIBLE_MS, MIN_GAP_MS } from '../runPickup';
import { useWebRuns } from '../useWebRuns';
import type { RunQueue, RunQueueHandlers } from '../webRunner';

const fakeQueue = () => ({ claim: vi.fn(async () => null), progress: vi.fn(async () => false), finish: vi.fn(async () => undefined) }) satisfies RunQueue;

let queue: ReturnType<typeof fakeQueue>;

beforeEach(() => {
  vi.useFakeTimers();
  queue = fakeQueue();
});
afterEach(() => vi.useRealTimers());

const showPanel = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
};
const hidePanel = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useWebRuns', () => {
  it('asks nothing without a workspace', async () => {
    renderHook(() => useWebRuns(null, queue));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(queue.claim).not.toHaveBeenCalled();
  });

  it('asks once when the panel opens on a workspace', async () => {
    renderHook(() => useWebRuns('w1', queue));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.claim).toHaveBeenCalledExactlyOnceWith('w1');
  });

  it('without push, asks every 30 seconds instead of every 5', async () => {
    renderHook(() => useWebRuns('w1', queue));
    await vi.advanceTimersByTimeAsync(FALLBACK_VISIBLE_MS * 2);
    expect(queue.claim).toHaveBeenCalledTimes(3);
  });

  it('asks when the panel becomes visible again or the network comes back', async () => {
    renderHook(() => useWebRuns('w1', queue));
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    hidePanel();
    showPanel();
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(queue.claim).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(queue.claim).toHaveBeenCalledTimes(3);
  });

  it('asks nothing more once the panel closes', async () => {
    const { unmount } = renderHook(() => useWebRuns('w1', queue));
    await vi.advanceTimersByTimeAsync(0);
    unmount();
    showPanel();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(queue.claim).toHaveBeenCalledTimes(1);
  });

  describe('with push', () => {
    const withPush = () => {
      const handlers: { current: RunQueueHandlers | null } = { current: null };
      const leave = vi.fn();
      const q = { ...fakeQueue(), listen: vi.fn((_ws: string, h: RunQueueHandlers) => ((handlers.current = h), leave)) } satisfies RunQueue;
      return { q, handlers, leave };
    };

    it('asks nothing while nothing is queued, however long the panel stays open', async () => {
      const { q, handlers } = withPush();
      renderHook(() => useWebRuns('w1', q));
      handlers.current!.onStatus(true);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      // Once on open, once when the channel joined (for anything queued in between).
      expect(q.claim).toHaveBeenCalledTimes(2);
      expect(q.listen).toHaveBeenCalledWith('w1', expect.anything());
    });

    it('asks as soon as a push says a run was queued', async () => {
      const { q, handlers } = withPush();
      renderHook(() => useWebRuns('w1', q));
      handlers.current!.onStatus(true);
      await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
      handlers.current!.onSignal();
      await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
      expect(q.claim).toHaveBeenCalledTimes(3);
    });

    it('falls back to asking every 30 seconds when push drops', async () => {
      const { q, handlers } = withPush();
      renderHook(() => useWebRuns('w1', q));
      handlers.current!.onStatus(true);
      await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
      handlers.current!.onStatus(false);
      await vi.advanceTimersByTimeAsync(FALLBACK_VISIBLE_MS);
      expect(q.claim).toHaveBeenCalledTimes(3);
    });

    it('leaves the channel when the panel closes or the workspace changes', async () => {
      const { q, leave } = withPush();
      const { rerender, unmount } = renderHook(({ ws }) => useWebRuns(ws, q), { initialProps: { ws: 'w1' } });
      rerender({ ws: 'w2' });
      expect(leave).toHaveBeenCalledTimes(1);
      expect(q.listen).toHaveBeenLastCalledWith('w2', expect.anything());
      unmount();
      expect(leave).toHaveBeenCalledTimes(2);
    });
  });
});
