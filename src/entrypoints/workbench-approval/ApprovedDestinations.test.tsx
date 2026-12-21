import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS_KEY, REMOVE_TYPE } from '../../apiWorkbench/destinationApprovals';
import { OAUTH_TOKEN_REMOVE_TYPE } from '../../apiWorkbench/oauthBridge';
import { OAUTH_TOKENS_KEY } from '../../apiWorkbench/oauthTokens';
import { SECRET_REMOVE_TYPE } from '../../apiWorkbench/secretBridge';
import { SECRETS_KEY } from '../../apiWorkbench/secretStore';

const account = vi.hoisted(() => ({ userId: 'u1' as string | null }));
vi.mock('../../apiWorkbench/workbenchAccess', () => ({
  createSupabaseWorkbenchAccess: () => ({
    currentUserId: async () => account.userId,
    workspaces: async () => [{ id: 'w1', name: 'Acme', signInAllowed: true }],
  }),
}));

import { ApprovedDestinations } from './ApprovedDestinations';

const store = (items: object[]) => ({ v: 1, items });
const stored = vi.hoisted(() => ({ value: undefined as unknown, secrets: undefined as unknown, tokens: undefined as unknown }));
const token = (over: object = {}) => ({ userId: 'u1', workspaceId: 'w1', origin: 'https://tok.test', settingsKey: 'k1', tokenOrigin: 'https://auth.test', grant: 'client_credentials', accessToken: 'ACCESS-CANARY', obtainedAt: 1, usableUntil: null, ...over });
const secret = (over: object = {}) => ({ userId: 'u1', workspaceId: 'w1', origin: 'https://keys.test', name: 'token', value: 'SECRET-VALUE-1', updatedAt: 1, ...over });
const sendMessage = vi.fn();

beforeEach(() => {
  account.userId = 'u1';
  sendMessage.mockReset();
  stored.value = store([
    { userId: 'u1', origin: 'https://api.test', approvedAt: 1 },
    { userId: 'u2', origin: 'https://other.test', approvedAt: 2 },
  ]);
  stored.secrets = { v: 1, items: [secret(), secret({ name: 'api_key', origin: 'https://keys2.test', updatedAt: 2 }), secret({ userId: 'u2', name: 'theirs' })] };
  stored.tokens = { v: 1, items: [token(), token({ userId: 'u2', origin: 'https://theirs.test' })] };
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      local: { get: vi.fn(async () => ({ [APPROVALS_KEY]: stored.value, [SECRETS_KEY]: stored.secrets })) },
      session: { get: vi.fn(async () => ({ [OAUTH_TOKENS_KEY]: stored.tokens })) },
    },
  });
});

describe('Approved API destinations page', () => {
  it("lists only this account's destinations and removes one", async () => {
    const user = userEvent.setup();
    sendMessage.mockImplementation(async () => {
      stored.value = store([]);
      return { ok: true };
    });
    render(<ApprovedDestinations />);
    expect(await screen.findByText('https://api.test')).toBeInTheDocument();
    expect(screen.queryByText('https://other.test')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove https://api.test' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: REMOVE_TYPE, origin: 'https://api.test' });
    expect(await screen.findByText('No destinations approved yet')).toBeInTheDocument();
  });

  it('says when a removal did not work', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false });
    render(<ApprovedDestinations />);
    await user.click(await screen.findByRole('button', { name: 'Remove https://api.test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove it.');
    await waitFor(() => expect(screen.getByText('https://api.test')).toBeInTheDocument());
  });

  it('asks the person to sign in when the extension has no account', async () => {
    account.userId = null;
    render(<ApprovedDestinations />);
    expect(await screen.findByText('Sign in to see approved destinations')).toBeInTheDocument();
  });

  it("lists this account's secrets by name, address and workspace, and never a value", async () => {
    render(<ApprovedDestinations />);
    const list = await screen.findByRole('region', { name: 'Secrets on this computer' });
    expect(list).toHaveTextContent('token');
    expect(list).toHaveTextContent('api_key');
    expect(list).toHaveTextContent('https://keys2.test');
    expect(list).toHaveTextContent('Acme');
    expect(list).not.toHaveTextContent('theirs');
    expect(document.body.textContent).not.toContain('SECRET-VALUE-1');
  });

  it('removes a secret through the worker, naming the workspace, address and name', async () => {
    const user = userEvent.setup();
    sendMessage.mockImplementation(async () => {
      stored.secrets = { v: 1, items: [] };
      return { ok: true };
    });
    render(<ApprovedDestinations />);
    await user.click(await screen.findByRole('button', { name: 'Remove secret token for https://keys.test' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: SECRET_REMOVE_TYPE, workspaceId: 'w1', origin: 'https://keys.test', name: 'token' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Secrets on this computer' })).not.toBeInTheDocument());
  });

  it('says when removing a secret did not work, and keeps it listed', async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ ok: false });
    render(<ApprovedDestinations />);
    await user.click(await screen.findByRole('button', { name: 'Remove secret token for https://keys.test' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Secrets on this computer' })).toHaveTextContent('token');
  });

  it('shows no secrets section when there are none', async () => {
    stored.secrets = undefined;
    render(<ApprovedDestinations />);
    await screen.findByText('https://api.test');
    expect(screen.queryByText('Secrets on this computer')).not.toBeInTheDocument();
  });

  it('lists only this account\'s tokens without their values, and removes one through the extension', async () => {
    const user = userEvent.setup();
    sendMessage.mockImplementation(async () => {
      stored.tokens = { v: 1, items: [] };
      return { ok: true };
    });
    render(<ApprovedDestinations />);
    expect(await screen.findByText('Tokens on this computer')).toBeInTheDocument();
    expect(screen.queryByText('https://theirs.test')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('ACCESS-CANARY');
    await user.click(screen.getByRole('button', { name: 'Remove token for https://tok.test' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: OAUTH_TOKEN_REMOVE_TYPE, workspaceId: 'w1', origin: 'https://tok.test', settingsKey: 'k1' });
    await waitFor(() => expect(screen.queryByText('Tokens on this computer')).not.toBeInTheDocument());
  });
});
