import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../store/useAuthStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../store/useAuthStore')>();
  return { ...real, signInEnabled: () => true };
});

const backend = vi.hoisted(() => ({
  listWorkspaces: vi.fn(),
  listMyInvites: vi.fn(),
  acceptInvite: vi.fn(),
  declineInvite: vi.fn(),
  createWorkspace: vi.fn(),
}));
vi.mock('../../../backend/workspaces', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../backend/workspaces')>();
  return { ...real, ...backend };
});

import { useAuthStore } from '../../../store/useAuthStore';
import { teamName, useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { HeaderMenu } from '../HeaderMenu';

const acme = { id: 'w1', name: 'Acme QA', role: 'reviewer', memberCount: 12, signInAllowed: true } as const;
const side = { id: 'w2', name: 'Side project', role: 'owner', memberCount: 1, signInAllowed: true } as const;
const invite = { id: 'i1', workspaceId: 'w3', workspaceName: 'Beta Labs', role: 'tester', invitedBy: 'Kiran Shah', expiresAt: '2026-12-17T00:00:00Z' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useWorkspaceStore.getState().clear();
  useAuthStore.setState({ status: 'signedIn', profile: { id: 'u1', method: 'google', name: 'Ravi Chandola', email: 'ravi@acme.in' } });
});

async function openMenu() {
  const user = userEvent.setup();
  render(<HeaderMenu />);
  await user.click(screen.getByTestId('header-menu-trigger'));
  return user;
}

describe('HeaderMenu workspaces', () => {
  it('lists workspaces, marks the open one and switches', async () => {
    backend.listWorkspaces.mockResolvedValue([acme, side]);
    backend.listMyInvites.mockResolvedValue([]);
    await act(() => useWorkspaceStore.getState().load('u1'));
    const user = await openMenu();
    const items = screen.getAllByTestId('workspace-item');
    expect(items.map((i) => i.textContent)).toEqual(['Acme QAReviewer', 'Side projectOwner']);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    await act(async () => {
      await user.click(items[1]!);
    });
    expect(useWorkspaceStore.getState().activeId).toBe('w2');
    expect(JSON.parse(window.localStorage.getItem('bhramastra:workspace')!)).toEqual({ u1: 'w2' });
  });

  it('remembers the last workspace per account and skips one whose sign-in method is off', async () => {
    window.localStorage.setItem('bhramastra:workspace', JSON.stringify({ u1: 'w2' }));
    backend.listWorkspaces.mockResolvedValue([acme, side]);
    backend.listMyInvites.mockResolvedValue([]);
    await act(() => useWorkspaceStore.getState().load('u1'));
    expect(useWorkspaceStore.getState().activeId).toBe('w2');

    backend.listWorkspaces.mockResolvedValue([{ ...acme, signInAllowed: false }, { ...side, id: 'w9' }]);
    await act(() => useWorkspaceStore.getState().load('u1'));
    expect(useWorkspaceStore.getState().activeId).toBe('w9');
    await openMenu();
    expect(screen.getAllByTestId('workspace-item')[0]).toHaveTextContent('Sign-in method off');
  });

  it('shows an invite with a dot on the avatar, and joining opens that workspace', async () => {
    let joined = false;
    backend.listWorkspaces.mockImplementation(async () => (joined ? [acme, { ...side, id: 'w3', name: 'Beta Labs', role: 'tester' }] : [acme]));
    backend.listMyInvites.mockImplementation(async () => (joined ? [] : [invite]));
    backend.acceptInvite.mockImplementation(async () => {
      joined = true;
      return 'w3';
    });
    await act(() => useWorkspaceStore.getState().load('u1'));
    render(<HeaderMenu />);
    expect(screen.getByTestId('header-invite-dot')).toBeInTheDocument();
    expect(screen.getByTestId('header-menu-trigger')).toHaveAccessibleName(/1 workspace invite/);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('header-menu-trigger'));
    const section = screen.getByTestId('workspace-section');
    expect(within(section).getByText(/Kiran Shah invited you to/)).toHaveTextContent('Kiran Shah invited you to Beta Labs as Tester');
    await act(async () => {
      await user.click(screen.getByTestId('invite-join'));
    });
    expect(backend.acceptInvite).toHaveBeenCalledWith('i1');
    expect(useWorkspaceStore.getState().activeId).toBe('w3');
    expect(useWorkspaceStore.getState().invites).toEqual([]);
  });

  it('shows the server message when joining is refused', async () => {
    backend.listWorkspaces.mockResolvedValue([]);
    backend.listMyInvites.mockResolvedValue([invite]);
    backend.acceptInvite.mockRejectedValue(new Error('This invite has expired. Ask for a new one.'));
    await act(() => useWorkspaceStore.getState().load('u1'));
    const user = await openMenu();
    await act(async () => {
      await user.click(screen.getByTestId('invite-join'));
    });
    await user.click(screen.getByTestId('header-menu-trigger'));
    expect(screen.getByTestId('workspace-error')).toHaveTextContent('This invite has expired. Ask for a new one.');
  });

  it('offers a team workspace to someone with none, named after them', async () => {
    let created = false;
    backend.listWorkspaces.mockImplementation(async () => (created ? [{ ...side, id: 'w5', name: "Ravi's team" }] : []));
    backend.listMyInvites.mockResolvedValue([]);
    backend.createWorkspace.mockImplementation(async () => {
      created = true;
      return 'w5';
    });
    await act(() => useWorkspaceStore.getState().load('u1'));
    const user = await openMenu();
    await act(async () => {
      await user.click(screen.getByTestId('workspace-create'));
    });
    expect(backend.createWorkspace).toHaveBeenCalledWith("Ravi's team");
    expect(useWorkspaceStore.getState().activeId).toBe('w5');
  });

  it('names a team from the first name', () => {
    expect(teamName('  Asha Rao ')).toBe("Asha's team");
    expect(teamName('')).toBe('My team');
  });
});

describe('HeaderMenu workspace refresh', () => {
  it('fetches invites again when the menu opens', async () => {
    backend.listWorkspaces.mockResolvedValue([]);
    backend.listMyInvites.mockResolvedValueOnce([]).mockResolvedValue([invite]);
    await act(() => useWorkspaceStore.getState().load('u1'));
    expect(useWorkspaceStore.getState().invites).toEqual([]);
    await openMenu();
    expect(await screen.findByTestId('invite-join')).toHaveTextContent('Join Beta Labs');
  });
});
