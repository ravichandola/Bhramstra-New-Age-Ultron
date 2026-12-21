import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS_KEY, REMOVE_TYPE } from '../../apiWorkbench/destinationApprovals';

const account = vi.hoisted(() => ({ userId: 'u1' as string | null }));
vi.mock('../../apiWorkbench/workbenchAccess', () => ({
  createSupabaseWorkbenchAccess: () => ({ currentUserId: async () => account.userId }),
}));

import { ApprovedDestinations } from './ApprovedDestinations';

const store = (items: object[]) => ({ v: 1, items });
const stored = vi.hoisted(() => ({ value: undefined as unknown }));
const sendMessage = vi.fn();

beforeEach(() => {
  account.userId = 'u1';
  sendMessage.mockReset();
  stored.value = store([
    { userId: 'u1', origin: 'https://api.test', approvedAt: 1 },
    { userId: 'u2', origin: 'https://other.test', approvedAt: 2 },
  ]);
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: { local: { get: vi.fn(async () => ({ [APPROVALS_KEY]: stored.value })) } },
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
});
