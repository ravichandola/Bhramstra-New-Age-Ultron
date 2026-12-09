import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNetworkTracker, NETWORK_EVENT } from '../networkTracker';

describe('installNetworkTracker', () => {
  const realFetch = window.fetch;
  afterEach(() => {
    window.fetch = realFetch;
    delete (window as unknown as Record<string, unknown>).__bhramastraNetPatched;
  });

  it('announces start and end of a fetch without changing its result or errors', async () => {
    const seen: Array<{ type: string; id: number }> = [];
    document.addEventListener(NETWORK_EVENT, (e) => seen.push(JSON.parse(String((e as CustomEvent).detail))));
    window.fetch = vi.fn().mockResolvedValueOnce('ok').mockRejectedValueOnce(new Error('boom')) as unknown as typeof fetch;
    installNetworkTracker();

    await expect(window.fetch('/a')).resolves.toBe('ok');
    await expect(window.fetch('/b')).rejects.toThrow('boom');
    await Promise.resolve();
    expect(seen.map((s) => `${s.type}${s.id}`)).toEqual(['start1', 'end1', 'start2', 'end2']);
  });

  it('only patches once', () => {
    window.fetch = vi.fn() as unknown as typeof fetch;
    installNetworkTracker();
    const patched = window.fetch;
    installNetworkTracker();
    expect(window.fetch).toBe(patched);
  });
});
