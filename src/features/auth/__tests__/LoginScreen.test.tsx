import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../auth/providers', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../auth/providers')>();
  return {
    ...real,
    signInWithEmail: vi.fn(),
    signUpWithEmail: vi.fn(),
    confirmEmailCode: vi.fn(),
    sendResetCode: vi.fn(),
    resetPassword: vi.fn(),
    resendEmailCode: vi.fn(),
    signInWithProvider: vi.fn(),
  };
});

import {
  confirmEmailCode,
  NeedsEmailCode,
  sendResetCode,
  SignInCancelled,
  signInWithEmail,
  signInWithProvider,
  signUpWithEmail,
} from '../../../auth/providers';
import type { AuthProfile } from '../../../auth/types';
import { useAuthStore } from '../../../store/useAuthStore';
import { LoginScreen } from '../LoginScreen';

const asha: AuthProfile = { id: 'u1', method: 'email', name: 'Asha Rao', email: 'asha@example.com' };

beforeAll(() => {
  // jsdom has no canvas; the screen must work without one.
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
});

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  useAuthStore.setState({ status: 'signedOut', profile: null, guest: false, lastMethod: null, lastEmail: null, introSeen: true });
});

const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('login-submit'));
  });
};

describe('LoginScreen', () => {
  it('offers email and password, the three providers and the guest way in', () => {
    render(<LoginScreen />);
    expect(screen.getByTestId('login-email')).toBeInTheDocument();
    expect(screen.getByTestId('login-password')).toBeInTheDocument();
    expect(screen.getByTestId('login-google')).toHaveTextContent('Continue with Google');
    expect(screen.getByTestId('login-microsoft')).toHaveTextContent('Continue with Microsoft');
    expect(screen.getByTestId('login-github')).toHaveTextContent('Continue with GitHub');
    expect(screen.getByTestId('login-guest')).toBeInTheDocument();
  });

  it('plays the intro the first time and can skip it', async () => {
    useAuthStore.setState({ introSeen: false });
    render(<LoginScreen />);
    expect(screen.getByTestId('login-skip')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('login-skip'));
    });
    expect(screen.queryByTestId('login-skip')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-screen')).toHaveClass('settled');
    expect(useAuthStore.getState().introSeen).toBe(true);
  });

  it('points at the empty or wrong fields and does not call the server', async () => {
    render(<LoginScreen />);
    type('login-email', 'asha@');
    await submit();
    expect(screen.getByText(/doesn’t look right/)).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(screen.getByTestId('login-email')).toHaveAttribute('aria-invalid', 'true');
    expect(signInWithEmail).not.toHaveBeenCalled();
  });

  it('signs in with email, remembers the address, then opens the app', async () => {
    vi.useFakeTimers();
    vi.mocked(signInWithEmail).mockResolvedValue(asha);
    render(<LoginScreen />);
    type('login-email', 'asha@example.com');
    type('login-password', 'secret123');
    await submit();
    expect(signInWithEmail).toHaveBeenCalledWith('asha@example.com', 'secret123');
    expect(screen.getByTestId('login-submit')).toHaveTextContent('Signed in');
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(useAuthStore.getState()).toMatchObject({ status: 'signedIn', lastEmail: 'asha@example.com', lastMethod: 'email' });
    vi.useRealTimers();
  });

  it('asks for the emailed code when the account is not confirmed', async () => {
    vi.mocked(signInWithEmail).mockRejectedValue(new NeedsEmailCode('asha@example.com'));
    vi.mocked(confirmEmailCode).mockResolvedValue(asha);
    render(<LoginScreen />);
    type('login-email', 'asha@example.com');
    type('login-password', 'secret123');
    await submit();
    expect(screen.getByText('Check your email')).toBeInTheDocument();
    type('login-code', '12a3456');
    expect(screen.getByTestId('login-code')).toHaveValue('123456');
    await submit();
    expect(confirmEmailCode).toHaveBeenCalledWith('asha@example.com', '123456');
  });

  it('creates an account with a password of at least 8 characters', async () => {
    vi.mocked(signUpWithEmail).mockRejectedValue(new NeedsEmailCode('new@example.com'));
    render(<LoginScreen />);
    fireEvent.click(screen.getByTestId('login-switch'));
    expect(screen.getByText('Create your account')).toBeInTheDocument();
    type('login-email', 'new@example.com');
    type('login-password', 'short');
    await submit();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    type('login-password', 'long-enough');
    await submit();
    expect(signUpWithEmail).toHaveBeenCalledWith('new@example.com', 'long-enough');
    expect(screen.getByText('Check your email')).toBeInTheDocument();
  });

  it('resets a forgotten password with a code', async () => {
    vi.mocked(sendResetCode).mockResolvedValue();
    render(<LoginScreen />);
    fireEvent.click(screen.getByText('Forgot password?'));
    type('login-email', 'asha@example.com');
    await submit();
    expect(sendResetCode).toHaveBeenCalledWith('asha@example.com');
    expect(screen.getByText('Set a new password')).toBeInTheDocument();
    expect(screen.getByTestId('login-newPassword')).toBeInTheDocument();
  });

  it('says nothing when the provider window is closed, and shows a real failure', async () => {
    vi.mocked(signInWithProvider).mockRejectedValueOnce(new SignInCancelled());
    render(<LoginScreen />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('login-github'));
    });
    expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();

    vi.mocked(signInWithProvider).mockRejectedValueOnce(new Error('No connection to the sign-in server. Check your internet.'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('login-microsoft'));
    });
    expect(screen.getByTestId('login-error')).toHaveTextContent('No connection');
  });

  it('marks the provider used last time', () => {
    useAuthStore.setState({ lastMethod: 'google' });
    render(<LoginScreen />);
    expect(screen.getByTestId('login-google')).toHaveTextContent('Last used');
  });

  it('continues without an account', async () => {
    render(<LoginScreen />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('login-guest'));
    });
    expect(useAuthStore.getState().status).toBe('guest');
  });
});
