import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../store/useAuthStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../store/useAuthStore')>();
  return { ...real, signInEnabled: () => true };
});

import { useAuthStore } from '../../../store/useAuthStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { PanelHeader } from '../PanelHeader';

const ws = { id: 'w1', name: 'Acme QA', role: 'reviewer', memberCount: 2, signInAllowed: true } as const;

beforeEach(() => {
  useAuthStore.setState({ status: 'signedIn', profile: { id: 'u1', method: 'google', name: 'Ravi', email: 'r@x.in' } });
  useWorkspaceStore.setState({ workspaces: [ws], activeId: 'w1' });
});

describe('PanelHeader workspace', () => {
  it('names the active workspace without opening the menu', () => {
    render(<PanelHeader />);
    expect(screen.getByTestId('header-workspace')).toHaveTextContent('Workspace: Acme QA');
  });

  it('shows nothing for a guest or when there is no active workspace', () => {
    useAuthStore.setState({ status: 'guest' });
    const view = render(<PanelHeader />);
    expect(screen.queryByTestId('header-workspace')).toBeNull();
    view.unmount();
    useAuthStore.setState({ status: 'signedIn' });
    useWorkspaceStore.setState({ workspaces: [], activeId: null });
    render(<PanelHeader />);
    expect(screen.queryByTestId('header-workspace')).toBeNull();
  });
});
