import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Services, WorkbenchSendUpdate } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { useWorkbenchSend } from './useWorkbenchSend';

const request = { definition: {} as never, variables: {} };

function setup(connected = true) {
  let report: (update: WorkbenchSendUpdate) => void = () => {};
  const cancel = vi.fn();
  const sendMock = vi.fn((_input, onUpdate) => { report = onUpdate; return { cancel }; });
  const services = { workbenchConnection: connected ? { check: vi.fn(), send: sendMock } : undefined } as unknown as Services;
  const wrapper = ({ children }: { children: ReactNode }) => <ServicesProvider services={services}>{children}</ServicesProvider>;
  const hook = renderHook(() => useWorkbenchSend('u1', 'w1'), { wrapper });
  return { ...hook, sendMock, cancel, report: (u: WorkbenchSendUpdate) => act(() => report(u)) };
}

describe('useWorkbenchSend', () => {
  it('is unavailable without a configured extension and does nothing on send', () => {
    const { result, sendMock } = setup(false);
    expect(result.current.available).toBe(false);
    let started = true;
    act(() => { started = result.current.send(request); });
    expect(started).toBe(false);
    expect(sendMock).not.toHaveBeenCalled();
    expect(result.current.state.phase).toBe('idle');
  });

  it('sends for the person and workspace, shows progress, and records the time at the end', () => {
    vi.useFakeTimers();
    try {
      const { result, sendMock, report } = setup();
      let first = false;
      act(() => { first = result.current.send(request); });
      expect(first).toBe(true);
      expect(sendMock).toHaveBeenCalledWith({ userId: 'u1', workspaceId: 'w1', ...request }, expect.any(Function));
      expect(result.current.state.phase).toBe('connecting');
      expect(result.current.busy).toBe(true);
      let second = true;
      act(() => { second = result.current.send(request); });
      expect(second).toBe(false);
      expect(sendMock).toHaveBeenCalledOnce();

      report({ kind: 'approval_required', origin: 'https://api.test' });
      expect(result.current.state.phase).toBe('approval');
      expect(result.current.elapsedMs).toBeNull();
      vi.advanceTimersByTime(250);
      report({ kind: 'event', final: true, event: { executionId: 'e', seq: 1, type: 'completed', data: { outcome: 'response', status: 204, truncated: false } } });
      expect(result.current.state.phase).toBe('done');
      expect(result.current.busy).toBe(false);
      expect(result.current.elapsedMs).toBe(250);

      act(() => result.current.send(request));
      expect(sendMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not count the wait for approval in the response time', () => {
    vi.useFakeTimers();
    try {
      const { result, report } = setup();
      act(() => result.current.send(request));
      report({ kind: 'approval_required', origin: 'https://api.test' });
      vi.advanceTimersByTime(8_000);
      report({ kind: 'approved' });
      vi.advanceTimersByTime(40);
      report({ kind: 'event', final: true, event: { executionId: 'e', seq: 1, type: 'completed', data: { outcome: 'response', status: 200, truncated: false } } });
      expect(result.current.elapsedMs).toBe(40);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the running send, and again on leaving the page', () => {
    const { result, cancel, unmount, report } = setup();
    act(() => result.current.send(request));
    act(() => result.current.cancel());
    expect(cancel).toHaveBeenCalledTimes(1);
    unmount();
    expect(cancel).toHaveBeenCalledTimes(2);
    report({ kind: 'interrupted' });
  });

  it('ignores updates from a send that was reset', () => {
    const { result, report } = setup();
    act(() => result.current.send(request));
    act(() => result.current.reset());
    report({ kind: 'approved' });
    expect(result.current.state.phase).toBe('idle');
  });
});

describe('useWorkbenchSend: runners', () => {
  const caps = {
    runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true, http2: true,
    maxBodyBytes: 100, privateNetwork: true, cookieHeader: true, rawCapture: false, concurrentSends: false,
  } as const;

  function withRunners(list: unknown) {
    const sendMock = vi.fn((_input, _onUpdate) => ({ cancel: vi.fn() }));
    const runners = vi.fn(async () => list as never);
    const services = { workbenchConnection: { check: vi.fn(), send: sendMock, runners } } as unknown as Services;
    const wrapper = ({ children }: { children: ReactNode }) => <ServicesProvider services={services}>{children}</ServicesProvider>;
    return { ...renderHook(() => useWorkbenchSend('u1', 'w1'), { wrapper }), sendMock, runners };
  }

  it('sends from the browser unless the Computer runner is chosen and ready', async () => {
    const { result, sendMock } = withRunners([{ runner: 'browser', state: 'ready' }, { runner: 'companion', state: 'ready', capabilities: caps, keyring: 'unavailable' }]);
    await vi.waitFor(() => expect(result.current.runners).toHaveLength(2));
    expect(result.current.runner).toBe('browser');
    act(() => { result.current.send(request); });
    expect(sendMock.mock.calls[0]![0]).not.toHaveProperty('runner');
    act(() => result.current.reset());

    act(() => result.current.chooseRunner!('companion'));
    expect(result.current.runner).toBe('companion');
    act(() => { result.current.send(request); });
    expect(sendMock.mock.calls[1]![0]).toMatchObject({ runner: 'companion' });
  });

  it('falls back to the browser when the companion is not ready, even if it was chosen', async () => {
    const { result, sendMock } = withRunners([{ runner: 'browser', state: 'ready' }, { runner: 'companion', state: 'unavailable' }]);
    await vi.waitFor(() => expect(result.current.runners).toHaveLength(2));
    act(() => result.current.chooseRunner!('companion'));
    expect(result.current.runner).toBe('browser');
    act(() => { result.current.send(request); });
    expect(sendMock.mock.calls[0]![0]).not.toHaveProperty('runner');
  });

  it('has no runners when the extension cannot list them, and asks again on refresh', async () => {
    const { result, runners } = withRunners('unavailable');
    await vi.waitFor(() => expect(runners).toHaveBeenCalledOnce());
    expect(result.current.runners).toEqual([]);
    act(() => result.current.refreshRunners!());
    await vi.waitFor(() => expect(runners).toHaveBeenCalledTimes(2));
  });
});
