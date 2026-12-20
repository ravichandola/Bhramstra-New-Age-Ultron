import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_VISIBLE_MS, MIN_GAP_MS } from '../runPickup';
import { useWebRuns } from '../useWebRuns';
import type { RunQueue } from '../webRunner';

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
});
