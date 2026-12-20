import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useLoad } from './useLoad';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useLoad', () => {
  it('loads data and keeps the existing contract', async () => {
    const { result } = renderHook(() => useLoad(async () => 'a', []));
    await waitFor(() => expect(result.current.data).toBe('a'));
    expect(result.current.error).toBeNull();
    expect(result.current.stale).toBe(false);
  });

  it('ignores a slow older answer that arrives after a newer one', async () => {
    const calls = [deferred<string>(), deferred<string>()];
    let n = 0;
    const { result } = renderHook(() => useLoad(() => calls[n++]!.promise, []));
    act(() => void result.current.reload());
    await act(async () => calls[1]!.resolve('new'));
    await act(async () => calls[0]!.resolve('old'));
    expect(result.current.data).toBe('new');
  });

  it('does not fail when the answer arrives after unmount', async () => {
    const d = deferred<string>();
    const { result, unmount } = renderHook(() => useLoad(() => d.promise, []));
    unmount();
    await act(async () => d.resolve('late'));
    expect(result.current.data).toBeNull();
  });

  it('is stale when a reload fails after data was loaded, and recovers', async () => {
    let fail = false;
    const { result } = renderHook(() =>
      useLoad(async () => {
        if (fail) throw new Error('down');
        return 'good';
      }, []),
    );
    await waitFor(() => expect(result.current.data).toBe('good'));
    fail = true;
    await act(async () => result.current.reload());
    expect(result.current.error).toBe('down');
    expect(result.current.data).toBe('good');
    expect(result.current.stale).toBe(true);
    fail = false;
    await act(async () => result.current.reload());
    expect(result.current.stale).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('is not stale when the first load fails', async () => {
    const { result } = renderHook(() => useLoad(async () => Promise.reject(new Error('x')), []));
    await waitFor(() => expect(result.current.error).toBe('x'));
    expect(result.current.stale).toBe(false);
  });
});
