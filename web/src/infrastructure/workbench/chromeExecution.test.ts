import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchSendUpdate } from '../../application/ports';
import { PING_MS, startExecution, type ExecutionRuntime } from './chromeExecution';
import { createChromeWorkbenchConnection } from './chromeConnection';

const id = 'abcdefghijklmnopabcdefghijklmnop';
const executionId = '9d7f4b1e-6a2c-4c7e-8f1d-3b5a7c9e1f20';
const user = '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2';
const workspace = '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f';
const definition = {
  id: 'draft', revision: 1, method: 'GET', url: 'https://api.test/items', query: [], headers: [],
  auth: { type: 'none' as const }, body: { kind: 'none' as const },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1_000, headersMs: 2_000, totalMs: 3_000 } },
};
const input = { userId: user, workspaceId: workspace, definition, variables: {} };
const event = (type: string, data: object, seq = 1) => ({
  type: 'BHRAMASTRA_WORKBENCH_EVENT', version: 1, event: { executionId, seq, type, data },
});
const completed = event('completed', { outcome: 'response', status: 200, truncated: false }, 3);

function setup(lastError?: { message: string }) {
  let message: (m: unknown) => void = () => {};
  let disconnect: () => void = () => {};
  const port = {
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: { addListener: (l: (m: unknown) => void) => { message = l; } },
    onDisconnect: { addListener: (l: () => void) => { disconnect = l; } },
  };
  const runtime: ExecutionRuntime = { connect: vi.fn(() => port), lastError };
  const updates: WorkbenchSendUpdate[] = [];
  const handle = startExecution(runtime, id, input, (u) => updates.push(u), () => executionId);
  return { port, runtime, updates, handle, receive: (m: unknown) => message(m), drop: () => disconnect() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Console execution client', () => {
  it('forwards optional attachments on EXECUTE', () => {
    const attachment = { partIndex: 0, fileName: 'a.bin', contentType: 'application/octet-stream', size: 3, dataBase64: 'YWJj' };
    const port = { postMessage: vi.fn(), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } };
    const runtime: ExecutionRuntime = { connect: vi.fn(() => port) };
    startExecution(runtime, id, {
      ...input,
      definition: { ...definition, method: 'POST', body: { kind: 'binary', fileRef: 'a.bin' } },
      attachments: [attachment],
    }, vi.fn(), () => executionId);
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ attachments: [attachment] }));
  });

  it('connects, posts one EXECUTE and reports events until the last one', () => {
    const { port, runtime, updates, receive } = setup();
    expect(runtime.connect).toHaveBeenCalledWith(id, { name: 'bhramastra-workbench-execute' });
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: 'BHRAMASTRA_WORKBENCH_EXECUTE', executionId, userId: user, workspaceId: workspace, version: 1,
    }));
    receive(event('accepted', {}, 1));
    receive({ type: 'BHRAMASTRA_WORKBENCH_STATE', version: 1, executionId, state: 'approval_required', origin: 'https://api.test' });
    receive({ type: 'BHRAMASTRA_WORKBENCH_STATE', version: 1, executionId, state: 'approved', origin: 'https://api.test' });
    receive(completed);
    receive(event('accepted', {}, 9));
    expect(updates.map((u) => u.kind)).toEqual(['event', 'approval_required', 'approved', 'event']);
    expect(updates.at(-1)).toMatchObject({ final: true });
    expect(updates[0]).toMatchObject({ final: false });
    expect(port.disconnect).toHaveBeenCalled();
  });

  it('pings while waiting and stops after the end', () => {
    const { port, receive } = setup();
    vi.advanceTimersByTime(PING_MS * 2);
    expect(port.postMessage.mock.calls.filter(([m]) => m.type === 'BHRAMASTRA_WORKBENCH_PING')).toHaveLength(2);
    receive(completed);
    vi.advanceTimersByTime(PING_MS * 3);
    expect(port.postMessage.mock.calls.filter(([m]) => m.type === 'BHRAMASTRA_WORKBENCH_PING')).toHaveLength(2);
  });

  it('reports a refusal and ignores events for another execution', () => {
    const { updates, receive } = setup();
    receive({ ...completed, event: { ...completed.event, executionId: user } });
    receive({ type: 'BHRAMASTRA_WORKBENCH_REFUSED', version: 1, executionId, reason: 'approval_denied' });
    expect(updates).toEqual([{ kind: 'refused', reason: 'approval_denied' }]);
  });

  it('treats an unreadable message as an incompatible extension', () => {
    const { updates, port, receive } = setup();
    receive({ type: 'SOMETHING_ELSE' });
    expect(updates).toEqual([{ kind: 'incompatible' }]);
    expect(port.disconnect).toHaveBeenCalled();
  });

  it('tells apart a missing extension, an old one and an interrupted request', () => {
    const missing = setup({ message: 'Could not establish connection.' });
    missing.drop();
    expect(missing.updates).toEqual([{ kind: 'unavailable' }]);

    const old = setup();
    old.drop();
    expect(old.updates).toEqual([{ kind: 'incompatible' }]);

    const cut = setup();
    cut.receive(event('accepted', {}));
    cut.drop();
    expect(cut.updates.map((u) => u.kind)).toEqual(['event', 'interrupted']);
  });

  it('sends CANCEL and then reports the extension\'s cancelled result', () => {
    const { port, handle, updates, receive } = setup();
    handle.cancel();
    expect(port.postMessage).toHaveBeenLastCalledWith({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId });
    receive(event('error', { outcome: 'cancelled', sent: false }));
    expect(updates).toEqual([{ kind: 'event', event: expect.objectContaining({ type: 'error' }), final: true }]);
    handle.cancel();
    expect(port.postMessage.mock.calls.filter(([m]) => m.type === 'BHRAMASTRA_WORKBENCH_CANCEL')).toHaveLength(1);
  });

  it('shows a cancelled request as interrupted if the port closes without a result', () => {
    const { handle, updates, drop } = setup();
    handle.cancel();
    drop();
    expect(updates).toEqual([{ kind: 'interrupted' }]);
  });

  it('gives up after the approval wait, the request deadline and a margin', () => {
    const { port, updates } = setup();
    vi.advanceTimersByTime(120_000 + 3_000 + 10_000 - 1);
    expect(updates).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(updates).toEqual([{ kind: 'interrupted' }]);
    expect(port.disconnect).toHaveBeenCalled();
  });

  it('does not connect for a request the extension would refuse', async () => {
    const runtime: ExecutionRuntime = { connect: vi.fn() };
    const updates: WorkbenchSendUpdate[] = [];
    startExecution(runtime, id, { ...input, definition: { ...definition, url: 'x'.repeat(9_000) } }, (u) => updates.push(u));
    await vi.advanceTimersByTimeAsync(0);
    expect(updates).toEqual([{ kind: 'invalid_request' }]);
    expect(runtime.connect).not.toHaveBeenCalled();
  });

  it('reports unavailable when connect throws', async () => {
    const updates: WorkbenchSendUpdate[] = [];
    startExecution({ connect: () => { throw new Error('no'); } }, id, input, (u) => updates.push(u));
    await vi.advanceTimersByTimeAsync(0);
    expect(updates).toEqual([{ kind: 'unavailable' }]);
  });
});

describe('Chrome Workbench connection send', () => {
  it('reports unavailable without a Chrome runtime or an extension ID', async () => {
    for (const bridge of [createChromeWorkbenchConnection(id, () => undefined), createChromeWorkbenchConnection('bad', () => ({ sendMessage: vi.fn(), connect: vi.fn() }))]) {
      const updates: WorkbenchSendUpdate[] = [];
      bridge.send(input, (u) => updates.push(u));
      await vi.advanceTimersByTimeAsync(0);
      expect(updates).toEqual([{ kind: 'unavailable' }]);
    }
  });

  it('opens a port through the runtime', () => {
    const connect = vi.fn(() => ({
      postMessage: vi.fn(), disconnect: vi.fn(),
      onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() },
    }));
    createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn(), connect })).send(input, vi.fn());
    expect(connect).toHaveBeenCalledWith(id, { name: 'bhramastra-workbench-execute' });
  });
});

describe('Console execution client: runner choice', () => {
  const start = (extra: object) => {
    const port = { postMessage: vi.fn(), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } };
    const runtime: ExecutionRuntime = { connect: vi.fn(() => port) };
    startExecution(runtime, id, { ...input, ...extra } as never, () => undefined, () => executionId);
    return port.postMessage.mock.calls[0]![0] as Record<string, unknown>;
  };

  it('names the Computer runner and the environment only when it is chosen', () => {
    expect(start({ runner: 'companion', environmentId: 'env-1' })).toMatchObject({ runner: 'companion', environmentId: 'env-1' });
    const browser = start({ runner: 'browser', environmentId: 'env-1' });
    expect(browser).not.toHaveProperty('runner');
    expect(browser).not.toHaveProperty('environmentId');
    expect(start({})).not.toHaveProperty('runner');
  });
});
