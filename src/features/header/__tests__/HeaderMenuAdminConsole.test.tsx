import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { adminConsoleUrl } from '../../../backend/adminConsole';
import { useAuthStore } from '../../../store/useAuthStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { HeaderMenu } from '../HeaderMenu';

const acme = { id: 'w1', name: 'Acme QA', role: 'reviewer', memberCount: 12, signInAllowed: true } as const;
const side = { id: 'w2', name: 'Side project', role: 'admin', memberCount: 3, signInAllowed: true } as const;

async function openMenuWith(workspaces: unknown[]) {
  backend.listWorkspaces.mockResolvedValue(workspaces);
  backend.listMyInvites.mockResolvedValue([]);
  await act(() => useWorkspaceStore.getState().load('u1'));
  const user = userEvent.setup();
  render(<HeaderMenu />);
  await user.click(screen.getByTestId('header-menu-trigger'));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useWorkspaceStore.getState().clear();
  useAuthStore.setState({ status: 'signedIn', profile: { id: 'u1', method: 'google', name: 'Ravi Chandola', email: 'ravi@acme.in' } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Open Admin Console in the account menu', () => {
  it('opens the Admin Console in a new tab for an owner or admin when WXT_ADMIN_URL is set', async () => {
    vi.stubEnv('WXT_ADMIN_URL', 'https://admin.acme.in');
    const create = vi.fn(async () => ({}));
    vi.stubGlobal('chrome', { tabs: { create } });
    const user = await openMenuWith([acme, side]);
    await user.click(await screen.findByRole('menuitem', { name: 'Open Admin Console' }));
    expect(create).toHaveBeenCalledWith({ url: 'https://admin.acme.in/' });
  });

  it('is hidden for people who only test or review', async () => {
    vi.stubEnv('WXT_ADMIN_URL', 'https://admin.acme.in');
    await openMenuWith([acme]);
    expect(await screen.findAllByTestId('workspace-item')).toHaveLength(1);
    expect(screen.queryByTestId('open-admin-console')).not.toBeInTheDocument();
  });

  it('is hidden when WXT_ADMIN_URL is not set', async () => {
    vi.stubEnv('WXT_ADMIN_URL', '');
    await openMenuWith([side]);
    expect(await screen.findAllByTestId('workspace-item')).toHaveLength(1);
    expect(screen.queryByTestId('open-admin-console')).not.toBeInTheDocument();
  });

  it('accepts only https addresses, or http on localhost', () => {
    vi.stubEnv('WXT_ADMIN_URL', 'http://localhost:5174');
    expect(adminConsoleUrl()).toBe('http://localhost:5174/');
    vi.stubEnv('WXT_ADMIN_URL', 'http://admin.acme.in');
    expect(adminConsoleUrl()).toBeNull();
    vi.stubEnv('WXT_ADMIN_URL', 'javascript:alert(1)');
    expect(adminConsoleUrl()).toBeNull();
  });
});

describe('Approved API destinations in the account menu', () => {
  it('opens the extension page only in a build that has the Workbench bridge', async () => {
    vi.stubEnv('WXT_ADMIN_URL', 'http://localhost:5174');
    vi.stubEnv('WXT_WORKBENCH_BRIDGE', '1');
    const create = vi.fn(async () => ({}));
    vi.stubGlobal('chrome', { tabs: { create }, runtime: { getURL: (path: string) => `chrome-extension://abc${path}` } });
    const user = await openMenuWith([acme]);
    await user.click(await screen.findByRole('menuitem', { name: 'Approved API destinations' }));
    expect(create).toHaveBeenCalledWith({ url: 'chrome-extension://abc/workbench-approval.html' });
  });

  it('is hidden without the bridge', async () => {
    vi.stubEnv('WXT_ADMIN_URL', 'http://localhost:5174');
    vi.stubEnv('WXT_WORKBENCH_BRIDGE', '');
    await openMenuWith([acme]);
    expect(await screen.findAllByTestId('workspace-item')).toHaveLength(1);
    expect(screen.queryByTestId('open-approved-destinations')).not.toBeInTheDocument();
  });
});
