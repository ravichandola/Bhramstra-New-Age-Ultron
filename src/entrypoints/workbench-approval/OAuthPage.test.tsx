import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OAUTH_CALLBACK_TYPE, OAUTH_PASSWORD_TYPE } from '../../apiWorkbench/oauthBridge';
import { OAUTH_PENDING_KEY } from '../../apiWorkbench/oauthPrompt';
import { OAuthPage } from './OAuthPage';

// WB-EXE-05
const pending = {
  id: 'p1', userId: 'u', workspaceId: 'w', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174', apiOrigin: 'https://api.test',
  settings: {
    grant: 'authorization_code', tokenUrl: 'https://tokens.test/oauth/token', authUrl: 'https://login.test/oauth/authorize', clientId: 'workbench',
    clientSecret: null, scopes: 'openid profile', audience: '', clientAuth: 'body',
  },
  state: 'state-secret', verifier: 'verifier-secret', authorizeUrl: 'https://login.test/oauth/authorize?state=state-secret',
  redirectUri: 'https://abc.chromiumapp.org/workbench-oauth', expiresAt: Date.now() + 60_000,
};

describe('OAuthPage', () => {
  const sendMessage = vi.fn();
  const launchWebAuthFlow = vi.fn();
  beforeEach(() => {
    sendMessage.mockReset().mockResolvedValue({ ok: true });
    launchWebAuthFlow.mockReset().mockResolvedValue('https://abc.chromiumapp.org/workbench-oauth?code=abc&state=state-secret');
    vi.stubGlobal('close', vi.fn());
    vi.stubGlobal('chrome', {
      runtime: { sendMessage }, identity: { launchWebAuthFlow },
      storage: { session: { get: vi.fn(async () => ({ [OAUTH_PENDING_KEY]: pending })) } },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows where the token is for, where the person signs in and where it comes from, large and plain', async () => {
    render(<OAuthPage id="p1" />);
    expect(await screen.findByRole('heading', { name: /api\.test/ })).toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Where it is used' });
    for (const text of ['Acme', 'https://api.test', 'https://login.test', 'https://tokens.test', 'workbench', 'openid profile', pending.redirectUri]) {
      expect(region).toHaveTextContent(text);
    }
  });

  it('never shows the state or the verifier', async () => {
    render(<OAuthPage id="p1" />);
    await screen.findByRole('heading');
    expect(document.body.textContent).not.toContain('verifier-secret');
    expect(document.body.textContent).not.toContain('state-secret');
  });

  it('opens the provider sign-in on Continue, sends the answer to the worker, and closes the window when it works', async () => {
    const user = userEvent.setup();
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(launchWebAuthFlow).toHaveBeenCalledWith({ url: pending.authorizeUrl, interactive: true });
    expect(sendMessage).toHaveBeenCalledWith({
      type: OAUTH_CALLBACK_TYPE, id: 'p1', redirectUrl: 'https://abc.chromiumapp.org/workbench-oauth?code=abc&state=state-secret',
    });
    await waitFor(() => expect(window.close).toHaveBeenCalled());
  });

  it('does not open the sign-in until Continue is pressed', async () => {
    render(<OAuthPage id="p1" />);
    await screen.findByRole('heading');
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('says so, and can try again, when the person closes the sign-in', async () => {
    const user = userEvent.setup();
    launchWebAuthFlow.mockRejectedValue(new Error('The user did not approve access.'));
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(window.close).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('says so when the sign-in gives back no address', async () => {
    const user = userEvent.setup();
    launchWebAuthFlow.mockResolvedValue(undefined);
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled');
  });

  it.each([
    [{ ok: false, code: 'oauth_token_failed', name: 'invalid_client' }, /did not give a token \(invalid_client\)/],
    [{ ok: false, code: 'oauth_token_unreachable' }, /Could not reach the token address/],
    [{ ok: false, code: 'state_mismatch' }, /did not match this request/],
    [{ ok: false, code: 'account_mismatch' }, /same account/],
    [{ ok: false, code: 'expired' }, /request has ended/],
    [{ ok: false, code: 'provider_error' }, /Could not get a token/],
  ])('explains a failure %j in plain words and keeps the window open', async (reply, text) => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue(reply);
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(window.close).not.toHaveBeenCalled();
  });

  it('explains it when the worker does not answer', async () => {
    const user = userEvent.setup();
    sendMessage.mockRejectedValue(new Error('gone'));
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not get a token');
  });

  it('offers only Close after the extension ended the sign-in with a failure', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false, code: 'oauth_token_failed', name: 'invalid_client' });
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('asks to press Get token again when the request has ended', async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage }, identity: { launchWebAuthFlow }, storage: { session: { get: vi.fn(async () => ({})) } } });
    render(<OAuthPage id="p1" />);
    expect(await screen.findByText(/press Get token in the Console again/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('closes on Cancel without signing in', async () => {
    const user = userEvent.setup();
    render(<OAuthPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(window.close).toHaveBeenCalled();
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
  });
});

describe('OAuthPage: password grant', () => {
  const sendMessage = vi.fn();
  const launchWebAuthFlow = vi.fn();
  const passwordPending = {
    ...pending,
    settings: { ...pending.settings, grant: 'password', authUrl: '', clientSecret: null },
    state: '', verifier: '', authorizeUrl: '', redirectUri: '',
  };
  beforeEach(() => {
    sendMessage.mockReset().mockResolvedValue({ ok: true });
    launchWebAuthFlow.mockReset();
    vi.stubGlobal('close', vi.fn());
    vi.stubGlobal('chrome', {
      runtime: { sendMessage }, identity: { launchWebAuthFlow },
      storage: { session: { get: vi.fn(async () => ({ [OAUTH_PENDING_KEY]: passwordPending })) } },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('warns that the grant is discouraged, shows where the token is used and comes from, and asks for the two values', async () => {
    render(<OAuthPage id="p1" />);
    expect(await screen.findByRole('heading', { name: /api\.test/ })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/RFC 9700/);
    expect(screen.getByRole('note')).toHaveTextContent(/not saved/i);
    expect(screen.getByRole('region', { name: 'Where it is used' })).toHaveTextContent('https://tokens.test');
    expect(screen.getByLabelText('User name')).toBeInTheDocument();
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'off');
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
  });

  it('sends the values once to the worker, empties the fields, and closes when it works', async () => {
    const user = userEvent.setup();
    render(<OAuthPage id="p1" />);
    await user.type(await screen.findByLabelText('User name'), 'ana@x.test');
    await user.type(screen.getByLabelText('Password'), 'hunter22');
    await user.click(screen.getByRole('button', { name: 'Get token' }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({ type: OAUTH_PASSWORD_TYPE, id: 'p1', username: 'ana@x.test', password: 'hunter22' });
    await waitFor(() => expect(window.close).toHaveBeenCalled());
    expect(launchWebAuthFlow).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('hunter22');
  });

  it('does not send without both values', async () => {
    const user = userEvent.setup();
    render(<OAuthPage id="p1" />);
    await user.type(await screen.findByLabelText('User name'), 'ana');
    expect(screen.getByRole('button', { name: 'Get token' })).toBeDisabled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('names the provider error without its words, clears the password, and lets the person type it again', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false, code: 'oauth_token_failed', name: 'invalid_grant' });
    render(<OAuthPage id="p1" />);
    await user.type(await screen.findByLabelText('User name'), 'ana');
    await user.type(screen.getByLabelText('Password'), 'wrong-one');
    await user.click(screen.getByRole('button', { name: 'Get token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid_grant');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('User name')).toHaveValue('ana');
    expect(document.body.textContent).not.toContain('wrong-one');
    expect(window.close).not.toHaveBeenCalled();
  });

  it('ends the window when the request is no longer valid', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false, code: 'expired' });
    render(<OAuthPage id="p1" />);
    await user.type(await screen.findByLabelText('User name'), 'ana');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Get token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This request has ended');
    expect(screen.queryByRole('button', { name: 'Get token' })).not.toBeInTheDocument();
  });
});
