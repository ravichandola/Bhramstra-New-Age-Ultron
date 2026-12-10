import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../store/useAuthStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../store/useAuthStore')>();
  return { ...real, signInEnabled: () => true };
});

import { useAuthStore } from '../../../store/useAuthStore';
import { HeaderMenu } from '../HeaderMenu';

beforeEach(() => {
  useAuthStore.setState({
    status: 'signedIn',
    profile: { id: 'u1', method: 'google', name: 'Ravi Chandola', email: 'ravi@example.com' },
  });
});

describe('HeaderMenu account', () => {
  it('shows the signed-in person as the menu button and signs out from the top of the menu', async () => {
    const user = userEvent.setup();
    render(<HeaderMenu />);
    expect(screen.getByTestId('header-avatar')).toHaveTextContent('RC');
    await user.click(screen.getByTestId('header-menu-trigger'));
    expect(screen.getByTestId('account-summary')).toHaveTextContent('ravi@example.com');
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent('Sign out');
    await act(async () => {
      await user.click(items[0]!);
    });
    expect(useAuthStore.getState().status).toBe('signedOut');
  });
});
