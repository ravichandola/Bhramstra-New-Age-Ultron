import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedOAuth } from './draftRequest';
import { OAuthTokenStatus, oauthStartMessage } from './OAuthTokenStatus';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

const target = (grant: 'client_credentials' | 'authorization_code' = 'client_credentials'): ResolvedOAuth => ({
  apiOrigin: 'https://api.test', tokenOrigin: 'https://auth.test',
  oauth: { grant, tokenUrl: 'https://auth.test/token', authUrl: '', clientId: 'c', scopes: '', audience: '', clientAuth: 'basic', clientSecret: { secret: 'client_secret' } },
});
const secrets = (over: Partial<WorkbenchSecrets> = {}): WorkbenchSecrets => ({
  status: vi.fn(), setup: vi.fn(), oauthStatus: vi.fn(), oauthStart: vi.fn(async () => ({ status: 'ready' as const })),
  oauthClear: vi.fn(async () => 'ready' as const), ...over,
});
const ready = (token: 'none' | 'valid' | 'expired' | 'refreshable', rest = {}) =>
  ({ key: 'k', result: { status: 'ready' as const, token, expiresAt: null, ...rest } });

describe('OAuthTokenStatus', () => {
  it('asks for an extension, and for settings', () => {
    const { rerender } = render(<OAuthTokenStatus target={target()} check={null} secrets={undefined} refresh={vi.fn()} />);
    expect(screen.getByText('Connect the Bhramastra extension to get a token.')).toBeInTheDocument();
    rerender(<OAuthTokenStatus target={null} check={null} secrets={secrets()} refresh={vi.fn()} />);
    expect(screen.getByText(/Fill in the request URL, token URL and client ID/)).toBeInTheDocument();
  });

  it('gets a token and refreshes the state', async () => {
    const s = secrets();
    const refresh = vi.fn(async () => {});
    render(<OAuthTokenStatus target={target()} check={ready('none')} secrets={s} refresh={refresh} />);
    expect(screen.getByText('No token')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Get token' }));
    expect(s.oauthStart).toHaveBeenCalledWith(target());
    expect(refresh).toHaveBeenCalled();
  });

  it('clears a token that exists', async () => {
    const s = secrets();
    render(<OAuthTokenStatus target={target()} check={ready('valid', { scope: 'read' })} secrets={s} refresh={vi.fn(async () => {})} />);
    expect(screen.getByText('Token ready')).toBeInTheDocument();
    expect(screen.getByText('read')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear token' }));
    expect(s.oauthClear).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Get new token' })).toBeInTheDocument();
  });

  it('shows the provider failure name and no token value', async () => {
    const s = secrets({ oauthStart: vi.fn(async () => ({ status: 'oauth_token_failed' as const, name: 'invalid_client' })) });
    render(<OAuthTokenStatus target={target()} check={ready('none')} secrets={s} refresh={vi.fn(async () => {})} />);
    await userEvent.click(screen.getByRole('button', { name: 'Get token' }));
    expect(await screen.findByText('The provider refused the token request (invalid_client).')).toBeInTheDocument();
  });

  it('shows the redirect address to register for authorization code only', () => {
    const redirectUri = 'https://abc.chromiumapp.org/workbench-oauth';
    const { rerender } = render(<OAuthTokenStatus target={target('authorization_code')} check={ready('none', { redirectUri })} secrets={secrets()} refresh={vi.fn()} />);
    expect(screen.getByText(redirectUri)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy/ })).toBeInTheDocument();
    rerender(<OAuthTokenStatus target={target()} check={ready('none', { redirectUri })} secrets={secrets()} refresh={vi.fn()} />);
    expect(screen.queryByText(redirectUri)).not.toBeInTheDocument();
  });

  it('explains an old extension', () => {
    render(<OAuthTokenStatus target={target()} check={{ key: 'k', result: { status: 'incompatible', token: 'none', expiresAt: null } }} secrets={secrets()} refresh={vi.fn()} />);
    expect(screen.getByText('Update the Bhramastra extension to use OAuth 2.0.')).toBeInTheDocument();
  });
});

describe('oauthStartMessage', () => {
  it('has no message when the token is ready, and one for every refusal', () => {
    expect(oauthStartMessage({ status: 'ready' })).toBeNull();
    expect(oauthStartMessage({ status: 'opened' })).toMatch(/Sign in/);
    expect(oauthStartMessage({ status: 'missing_secret', name: 'client_secret' })).toContain('"client_secret"');
    for (const status of ['busy', 'incompatible', 'oauth_not_approved', 'oauth_token_unreachable', 'invalid_settings', 'sign_in_required'] as const) {
      expect(oauthStartMessage({ status })).toBeTruthy();
    }
  });
});
