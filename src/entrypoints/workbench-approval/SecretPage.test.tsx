import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECRET_PENDING_KEY } from '../../apiWorkbench/secretPrompt';
import { SECRET_SAVE_TYPE } from '../../apiWorkbench/secretBridge';
import { SecretPage } from './SecretPage';

const pending = {
  id: 'p1', userId: 'u', workspaceId: 'w', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174',
  origin: 'https://api.test', name: 'token', expiresAt: Date.now() + 60_000,
};
const canary = 'canary-Value-123';

describe('SecretPage', () => {
  const sendMessage = vi.fn();
  beforeEach(() => {
    sendMessage.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal('close', vi.fn());
    vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { session: { get: vi.fn(async () => ({ [SECRET_PENDING_KEY]: pending })) } } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the name, the workspace and the one address the value is sent to', async () => {
    render(<SecretPage id="p1" />);
    expect(await screen.findByRole('heading', { name: /token/ })).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getAllByText(/https:\/\/api\.test/).length).toBeGreaterThan(0);
  });

  it('takes the value in a password field and never shows it as text', async () => {
    const user = userEvent.setup();
    render(<SecretPage id="p1" />);
    const field = await screen.findByLabelText('Secret value');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('autocomplete', 'off');
    await user.type(field, canary);
    expect(document.body.textContent).not.toContain(canary);
  });

  it('sends the value to the worker, then closes the window', async () => {
    const user = userEvent.setup();
    render(<SecretPage id="p1" />);
    await user.type(await screen.findByLabelText('Secret value'), canary);
    await user.click(screen.getByRole('button', { name: 'Save secret' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: SECRET_SAVE_TYPE, id: 'p1', value: canary });
    await waitFor(() => expect(window.close).toHaveBeenCalled());
  });

  it('cannot save an empty value', async () => {
    render(<SecretPage id="p1" />);
    expect(await screen.findByRole('button', { name: 'Save secret' })).toBeDisabled();
  });

  it('says so, clears the field and keeps the window open when the save did not work', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false });
    render(<SecretPage id="p1" />);
    const field = await screen.findByLabelText('Secret value');
    await user.type(field, canary);
    await user.click(screen.getByRole('button', { name: 'Save secret' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/);
    expect(window.close).not.toHaveBeenCalled();
    expect(field).toHaveValue('');
    sendMessage.mockRejectedValue(new Error('gone'));
    await user.type(field, 'again');
    await user.click(screen.getByRole('button', { name: 'Save secret' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('closes on Cancel without sending anything', async () => {
    const user = userEvent.setup();
    render(<SecretPage id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(window.close).toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows that the request ended for an unknown or expired id', async () => {
    render(<SecretPage id="other" />);
    expect(await screen.findByText(/This request has ended/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Secret value')).not.toBeInTheDocument();
  });
});
