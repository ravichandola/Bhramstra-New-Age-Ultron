// @vitest-environment node
import { WORKBENCH_BRIDGE_VERSION, type WorkbenchHelloResponse } from '@bhramastra/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createExtensionHelloListener } from './extensionHello';

const origin = 'http://localhost:5174';
const userId = '01c46c0c-20f5-40b9-a7a9-ac121130ef71';
const workspaceId = '0bc18ecb-f7a1-4011-8b22-cf93cc54fdd6';
const otherId = '2c2c2080-e38b-4e58-a38e-b131dc1d7d6d';
const hello = { type: 'BHRAMASTRA_WORKBENCH_HELLO', version: WORKBENCH_BRIDGE_VERSION, userId, workspaceId };
const sender = { origin, frameId: 0, documentLifecycle: 'active' as const };

function setup() {
  const access = {
    currentUserId: vi.fn<() => Promise<string | null>>().mockResolvedValue(userId),
    workspaces: vi.fn<() => Promise<{ id: string; signInAllowed: boolean }[]>>()
      .mockResolvedValue([{ id: workspaceId, signInAllowed: true }]),
    workspaceEnabled: vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true),
  };
  const listener = createExtensionHelloListener(origin, access);
  const reply = vi.fn<(response: WorkbenchHelloResponse) => void>();
  async function status(expected: WorkbenchHelloResponse['status']) {
    await vi.waitFor(() => expect(reply).toHaveBeenCalledExactlyOnceWith({
      type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: expected,
    }));
  }
  return { access, listener, reply, status };
}

describe('Workbench extension connection check', () => {
  it.each([
    { origin: 'http://localhost:5175', frameId: 0 },
    { origin: 'https://localhost:5174', frameId: 0 },
    { origin, frameId: 1 },
    { origin, frameId: undefined },
    { origin: undefined, frameId: 0 },
    { origin, frameId: 0, id: 'another-extension' },
    { origin, frameId: 0, documentLifecycle: 'prerender' as const },
  ])('ignores unmatched, embedded or inactive senders ($origin, frame $frameId)', (source) => {
    const { access, listener, reply } = setup();
    expect(listener(hello, source, reply)).toBeUndefined();
    expect(access.currentUserId).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...hello, type: 'BHRAMASTRA_WORKBENCH_SEND' },
    { ...hello, userId: 'invalid-account' },
    { ...hello, workspaceId: 'invalid-workspace' },
    { ...hello, version: 0 },
    { ...hello, extra: true },
  ])('ignores invalid or unrelated messages (%j)', (message) => {
    const { access, listener, reply } = setup();
    expect(listener(message, sender, reply)).toBeUndefined();
    expect(access.currentUserId).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('reports a version mismatch without an account check', async () => {
    const { access, listener, reply, status } = setup();
    expect(listener({ ...hello, version: WORKBENCH_BRIDGE_VERSION + 1 }, sender, reply)).toBeUndefined();
    await status('incompatible');
    expect(access.currentUserId).not.toHaveBeenCalled();
  });

  it.each([
    [null, 'sign_in_required'],
    [otherId, 'account_mismatch'],
  ] as const)('does not load the workspace for a missing or mismatched account (%s)', async (id, result) => {
    const { access, listener, reply, status } = setup();
    access.currentUserId.mockResolvedValue(id);
    expect(listener(hello, sender, reply)).toBe(true);
    await status(result);
    expect(access.workspaces).not.toHaveBeenCalled();
    expect(access.workspaceEnabled).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', []],
    ['different workspace', [{ id: otherId, signInAllowed: true }]],
    ['sign-in disallowed', [{ id: workspaceId, signInAllowed: false }]],
  ] as const)('does not read flags for an inaccessible workspace (%s)', async (_reason, workspaces) => {
    const { access, listener, reply, status } = setup();
    access.workspaces.mockResolvedValue([...workspaces]);
    expect(listener(hello, sender, reply)).toBe(true);
    await status('workspace_unavailable');
    expect(access.workspaceEnabled).not.toHaveBeenCalled();
  });

  it('reports a disabled workspace without exposing details', async () => {
    const { access, listener, reply, status } = setup();
    access.workspaceEnabled.mockResolvedValue(false);
    expect(listener(hello, sender, reply)).toBe(true);
    await status('workspace_unavailable');
  });

  it('returns a generic failure when the backend cannot check access', async () => {
    const { access, listener, reply, status } = setup();
    access.workspaceEnabled.mockRejectedValue(new Error('Internal example diagnostic'));
    expect(listener(hello, sender, reply)).toBe(true);
    await status('check_failed');
  });

  it('reports ready only for an enabled workspace and same account', async () => {
    const { access, listener, reply, status } = setup();
    expect(listener(hello, sender, reply)).toBe(true);
    await status('ready');
    expect(access.workspaceEnabled).toHaveBeenCalledExactlyOnceWith(workspaceId);
  });

  it('rejects readiness when the account changes while workspace access is loading', async () => {
    const { access, listener, reply, status } = setup();
    access.currentUserId.mockResolvedValueOnce(userId).mockResolvedValueOnce(otherId);
    expect(listener(hello, sender, reply)).toBe(true);
    await status('account_mismatch');
  });
});
