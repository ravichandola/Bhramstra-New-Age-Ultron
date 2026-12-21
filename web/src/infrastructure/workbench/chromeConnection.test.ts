import { describe, expect, it, vi } from 'vitest';
import { configuredWorkbenchExtensionId, createChromeWorkbenchConnection } from './chromeConnection';

const id = 'abcdefghijklmnopabcdefghijklmnop';
const user = '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2';
const workspace = '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f';
const ready = { type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: 1, status: 'ready' };

describe('Chrome Workbench connection', () => {
  it('accepts only an explicit valid ID or an ID on the official storefront', () => {
    expect(configuredWorkbenchExtensionId(id, null)).toBe(id);
    expect(configuredWorkbenchExtensionId(undefined, `https://chromewebstore.google.com/detail/bhramastra/${id}`)).toBe(id);
    expect(configuredWorkbenchExtensionId('invalid', `https://chromewebstore.google.com/detail/${id}`)).toBeNull();
    expect(configuredWorkbenchExtensionId(undefined, `https://example.test/detail/${id}`)).toBeNull();
    expect(configuredWorkbenchExtensionId(undefined, `https://chromewebstore.google.com.example.test/detail/${id}`)).toBeNull();
  });

  it('sends only a versioned hello and accepts a valid status', async () => {
    const sendMessage = vi.fn((_id, _request, reply) => reply(ready));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.check(user, workspace)).toBe('ready');
    expect(sendMessage).toHaveBeenCalledWith(id, {
      type: 'BHRAMASTRA_WORKBENCH_HELLO', version: 1, userId: user, workspaceId: workspace,
    }, expect.any(Function));
  });

  it('handles absent Chrome runtime, Chrome errors and incompatible replies', async () => {
    expect(await createChromeWorkbenchConnection(id, () => undefined).check(user, workspace)).toBe('unavailable');
    const sendMessage = vi.fn((_id, _request, reply) => reply(ready));
    const rejected = createChromeWorkbenchConnection(id, () => ({ sendMessage, lastError: { message: 'No receiver' } }));
    expect(await rejected.check(user, workspace)).toBe('unavailable');
    sendMessage.mockImplementation((_id, _request, reply) => reply({ ...ready, version: 2 }));
    expect(await createChromeWorkbenchConnection(id, () => ({ sendMessage })).check(user, workspace)).toBe('incompatible');
  });

  it('times out when the extension does not answer', async () => {
    vi.useFakeTimers();
    try {
      const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn() }));
      const pending = bridge.check(user, workspace);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await pending).toBe('unavailable');
    } finally {
      vi.useRealTimers();
    }
  });
});
