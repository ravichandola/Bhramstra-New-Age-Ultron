// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { isConsoleSender, verifyWorkbenchAccess, type WorkbenchAccess } from './workbenchAccess';

vi.mock('../backend/supabase', () => ({ backendConfigured: () => false, supabase: vi.fn() }));
vi.mock('../backend/workspaces', () => ({ listWorkspaces: vi.fn() }));

const origin = 'http://localhost:5174';

describe('isConsoleSender', () => {
  it('accepts the top frame of an active page at the exact origin', () => {
    expect(isConsoleSender(origin, { origin, frameId: 0 })).toBe(true);
    expect(isConsoleSender(origin, { origin, frameId: 0, documentLifecycle: 'active' })).toBe(true);
  });

  it.each([
    undefined,
    { origin: 'http://localhost:5175', frameId: 0 },
    { origin, frameId: 1 },
    { origin, frameId: 0, id: 'another-extension' },
    { origin, frameId: 0, documentLifecycle: 'cached' as const },
  ])('rejects %j', (sender) => {
    expect(isConsoleSender(origin, sender)).toBe(false);
  });
});

describe('verifyWorkbenchAccess', () => {
  const access = (over: Partial<WorkbenchAccess> = {}): WorkbenchAccess => ({
    currentUserId: async () => 'u1',
    workspaces: async () => [{ id: 'w1', signInAllowed: true }],
    workspaceEnabled: async () => true,
    ...over,
  });

  it('is ready only when account, membership and switch all agree', async () => {
    expect(await verifyWorkbenchAccess(access(), 'u1', 'w1')).toBe('ready');
    expect(await verifyWorkbenchAccess(access({ workspaceEnabled: async () => false }), 'u1', 'w1')).toBe('workspace_unavailable');
    expect(await verifyWorkbenchAccess(access(), 'u2', 'w1')).toBe('account_mismatch');
    expect(await verifyWorkbenchAccess(access({ currentUserId: async () => null }), 'u1', 'w1')).toBe('sign_in_required');
  });

  it('fails closed when a read throws', async () => {
    expect(await verifyWorkbenchAccess(access({ workspaces: async () => { throw new Error('x'); } }), 'u1', 'w1')).toBe('check_failed');
  });
});
