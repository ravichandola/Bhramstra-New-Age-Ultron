import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DECISION_TYPE, PENDING_KEY } from '../../apiWorkbench/approvalPrompt';
import { ApprovalPage, readPending } from './ApprovalPage';

const pending = {
  id: 'id1', userId: 'u', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174',
  origin: 'https://api.test', method: 'POST', expiresAt: Date.now() + 60_000,
};

describe('readPending', () => {
  it('accepts a live matching record only', () => {
    expect(readPending(pending, 'id1', Date.now())).toEqual(pending);
    expect(readPending(pending, 'other', Date.now())).toBeNull();
    expect(readPending(pending, 'id1', pending.expiresAt + 1)).toBeNull();
    expect(readPending({ ...pending, origin: 5 }, 'id1', Date.now())).toBeNull();
    expect(readPending(undefined, 'id1', Date.now())).toBeNull();
  });
});

describe('ApprovalPage', () => {
  const sendMessage = vi.fn();
  beforeEach(() => {
    sendMessage.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('close', vi.fn());
    vi.stubGlobal('chrome', {
      runtime: { sendMessage },
      storage: { session: { get: vi.fn(async () => ({ [PENDING_KEY]: pending })) } },
    });
  });

  it('shows the destination and sends the decision', async () => {
    const user = userEvent.setup();
    render(<ApprovalPage id="id1" />);
    expect(await screen.findByText('https://api.test')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Allow this destination' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: DECISION_TYPE, id: 'id1', allow: true });
    await waitFor(() => expect(window.close).toHaveBeenCalled());
  });

  it('sends a denial', async () => {
    const user = userEvent.setup();
    render(<ApprovalPage id="id1" />);
    await user.click(await screen.findByRole('button', { name: 'Deny' }));
    expect(sendMessage).toHaveBeenCalledWith({ type: DECISION_TYPE, id: 'id1', allow: false });
  });

  it('says the request has ended when nothing matches', async () => {
    render(<ApprovalPage id="stale" />);
    expect(await screen.findByText(/has ended/)).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
