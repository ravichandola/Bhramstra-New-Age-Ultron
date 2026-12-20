import { beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  listWorkspaces: vi.fn(), listMyInvites: vi.fn(), acceptInvite: vi.fn(), declineInvite: vi.fn(), createWorkspace: vi.fn(),
}));
vi.mock('../../backend/workspaces', async (importOriginal) => ({ ...(await importOriginal<object>()), ...backend }));

import { useFeedbackStore } from '../../shared/confirm';
import { useWorkspaceStore } from '../useWorkspaceStore';

const acme = { id: 'w1', name: 'Acme QA', role: 'reviewer', memberCount: 2, signInAllowed: true };
const side = { id: 'w2', name: 'Side', role: 'owner', memberCount: 1, signInAllowed: true };
const invite = { id: 'i1', workspaceId: 'w3', workspaceName: 'Beta Labs', role: 'tester', invitedBy: 'K', expiresAt: 'x' };
const toasts = () => useFeedbackStore.getState().toasts.map((t) => [t.tone, t.message]);

beforeEach(async () => {
  vi.clearAllMocks();
  window.localStorage.clear();
  backend.listWorkspaces.mockResolvedValue([acme, side]);
  backend.listMyInvites.mockResolvedValue([invite]);
  useWorkspaceStore.getState().clear();
  await useWorkspaceStore.getState().load('u1');
  useFeedbackStore.setState({ toasts: [] });
});

describe('workspace toasts', () => {
  it('confirms a switch', async () => {
    await useWorkspaceStore.getState().switchTo('w2');
    expect(toasts()).toEqual([['success', 'Switched to Side']]);
  });

  it('confirms join, decline and create', async () => {
    backend.acceptInvite.mockResolvedValue('w3');
    await useWorkspaceStore.getState().join('i1');
    backend.declineInvite.mockResolvedValue(undefined);
    await useWorkspaceStore.getState().decline('i1');
    backend.createWorkspace.mockResolvedValue('w9');
    await useWorkspaceStore.getState().createTeam('Ravi Chandola');
    expect(toasts()).toEqual([
      ['success', 'Joined Beta Labs'],
      ['success', 'Declined the invite to Beta Labs'],
      ['success', "Created Ravi's team"],
    ]);
  });

  it('shows a failure as an error toast and keeps it in the store', async () => {
    backend.acceptInvite.mockRejectedValue(new Error('This invite has expired.'));
    await useWorkspaceStore.getState().join('i1');
    expect(toasts()).toEqual([['error', 'This invite has expired.']]);
    expect(useWorkspaceStore.getState().error).toBe('This invite has expired.');
  });

  it('stays quiet for the initial load', async () => {
    useFeedbackStore.setState({ toasts: [] });
    await useWorkspaceStore.getState().load('u1');
    expect(toasts()).toEqual([]);
  });
});
