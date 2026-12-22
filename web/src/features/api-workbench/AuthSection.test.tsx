import type { AuthProfile } from '@bhramastra/api-contracts';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { AuthSection } from './AuthSection';
import { authForType, NO_AUTH, type DraftAuth } from './draftRequest';

function Harness({ start = NO_AUTH, authProfiles }: { start?: DraftAuth; authProfiles?: Record<string, AuthProfile> }) {
  const [auth, setAuth] = useState<DraftAuth>(start);
  return <AuthSection auth={auth} onChange={setAuth} authProfiles={authProfiles} token={auth.type === 'oauth2' ? <p>token card</p> : undefined} />;
}

describe('AuthSection: OAuth 2.0', () => {
  it('offers OAuth 2.0 as a type and shows its fields and the token card', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('radio', { name: 'OAuth 2.0' }));
    expect(screen.getByLabelText('Token URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Client ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Client secret name')).toHaveValue('client_secret');
    expect(screen.queryByLabelText('Authorization URL')).not.toBeInTheDocument();
    expect(screen.getByText('token card')).toBeInTheDocument();
  });

  it('asks for the authorization URL only for authorization code, and lets the secret be empty', async () => {
    render(<Harness start={authForType('oauth2')} />);
    await userEvent.selectOptions(screen.getByLabelText('Grant type'), 'authorization_code');
    expect(screen.getByLabelText('Authorization URL')).toBeInTheDocument();
    expect(screen.getByText(/Leave it empty for a public client/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Client secret name'));
    expect(screen.getByLabelText('Client secret name')).toHaveValue('');
  });

  it('keeps what is typed in the fields', async () => {
    render(<Harness start={authForType('oauth2')} />);
    await userEvent.type(screen.getByLabelText('Token URL'), 'https://auth.test/token');
    await userEvent.type(screen.getByLabelText('Scopes'), 'read');
    expect(screen.getByLabelText('Token URL')).toHaveValue('https://auth.test/token');
    expect(screen.getByLabelText('Scopes')).toHaveValue('read');
  });

  it('offers "Profile" to select a named profile from the active environment and warns if missing', async () => {
    const authProfiles: Record<string, AuthProfile> = {
      admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
    };
    render(<Harness authProfiles={authProfiles} />);
    const profileRadio = screen.getByRole('radio', { name: 'Profile' });
    expect(profileRadio.closest('label')).toHaveClass('select-none');
    expect(profileRadio.nextElementSibling).toHaveClass('whitespace-nowrap');
    await userEvent.click(profileRadio);
    await userEvent.selectOptions(screen.getByLabelText('Auth profile'), 'admin');
    expect(screen.getByText(/Resolves to:/)).toHaveTextContent('Bearer token (secret admin_token)');

    cleanup();
    render(<Harness start={{ type: 'profile', name: 'missing' }} authProfiles={authProfiles} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/not found in the active environment/i);
  });

  it('offers the password grant with a warning, no authorization URL, and no place to type a password', async () => {
    render(<Harness start={authForType('oauth2')} />);
    await userEvent.selectOptions(screen.getByLabelText('Grant type'), 'password');
    expect(screen.getByRole('option', { name: /Password/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Authorization URL')).not.toBeInTheDocument();
    expect(screen.getByText(/RFC 9700/)).toBeInTheDocument();
    expect(screen.getByText(/never saved/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^(User name|Username|Password)$/)).not.toBeInTheDocument();
    expect(screen.getByText(/Leave it empty for a public client/)).toBeInTheDocument();
  });

  it('shows no warning for the other grants', async () => {
    render(<Harness start={authForType('oauth2')} />);
    expect(screen.queryByText(/RFC 9700/)).not.toBeInTheDocument();
  });
});
