import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../store/useAuthStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../store/useAuthStore')>();
  return { ...real, signInEnabled: () => true };
});

import { useFeedbackStore } from '../../../shared/confirm';
import { useAuthStore } from '../../../store/useAuthStore';
import { useSessionStore } from '../../../store/useSessionStore';
import { useSyncStore } from '../../../store/useSyncStore';
import { HeaderMenu } from '../HeaderMenu';

beforeEach(() => {
  useFeedbackStore.setState({ request: null, toasts: [] });
  useSessionStore.setState({ session: null });
  useSyncStore.setState({ pending: 0 });
  useAuthStore.setState({ status: 'signedIn', profile: { id: 'u1', method: 'google', name: 'Ravi Chandola', email: 'r@x.in' } });
});

async function pressSignOut() {
  const user = userEvent.setup();
  render(<HeaderMenu />);
  await user.click(screen.getByTestId('header-menu-trigger'));
  await act(async () => { await user.click(screen.getByTestId('account-menu-item')); });
}

describe('HeaderMenu sign out', () => {
  it('signs out at once when nothing is live or unsent', async () => {
    await pressSignOut();
    expect(useFeedbackStore.getState().request).toBeNull();
    expect(useAuthStore.getState().status).toBe('signedOut');
  });

  it('asks first during a recording, naming it and the unsent changes, and stays signed in on cancel', async () => {
    useSessionStore.setState({ session: { id: 's', status: 'recording' } as never, actions: [{}, {}] as never });
    useSyncStore.setState({ pending: 3 });
    await pressSignOut();
    await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
    const request = useFeedbackStore.getState().request!;
    expect(request.details?.join(' ')).toMatch(/recording is running with 2 steps/);
    expect(request.details?.join(' ')).toMatch(/3 changes have not been sent/);
    await act(async () => { request.resolve(false); });
    expect(useAuthStore.getState().status).toBe('signedIn');
  });

  it('signs out after the person confirms', async () => {
    useSyncStore.setState({ pending: 1 });
    await pressSignOut();
    await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
    await act(async () => { useFeedbackStore.getState().request!.resolve(true); });
    await waitFor(() => expect(useAuthStore.getState().status).toBe('signedOut'));
  });
});
