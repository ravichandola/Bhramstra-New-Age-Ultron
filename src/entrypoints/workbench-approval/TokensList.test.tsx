import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TokenListing } from '../../apiWorkbench/oauthTokens';
import { TokensList } from './TokensList';

const item = (over: Partial<TokenListing> = {}): TokenListing => ({
  userId: 'u1', workspaceId: 'w1', origin: 'https://api.test', settingsKey: 'k1', tokenOrigin: 'https://auth.test',
  grant: 'client_credentials', obtainedAt: 1, usableUntil: 10_000, hasRefreshToken: false, ...over,
});

describe('TokensList', () => {
  it('renders nothing when there are no tokens', () => {
    const { container } = render(<TokensList items={[]} workspaceNames={{}} onRemove={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the API, grant, scopes and workspace, and whether a token expired or renews', () => {
    render(<TokensList now={20_000} workspaceNames={{ w1: 'Acme' }} onRemove={vi.fn()} items={[
      item({ scope: 'read' }),
      item({ settingsKey: 'k2', origin: 'https://other.test', grant: 'authorization_code', hasRefreshToken: true, workspaceId: 'w9' }),
    ]} />);
    expect(screen.getByText('Client credentials, read, expired')).toBeInTheDocument();
    expect(screen.getByText('Authorization code, renews automatically')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Another workspace')).toBeInTheDocument();
  });

  it('removes the token that was chosen', async () => {
    const onRemove = vi.fn();
    const target = item({ settingsKey: 'k2', origin: 'https://other.test' });
    render(<TokensList items={[item(), target]} workspaceNames={{}} onRemove={onRemove} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove token for https://other.test' }));
    expect(onRemove).toHaveBeenCalledWith(target);
  });
});
