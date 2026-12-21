import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SecretListing } from '../../apiWorkbench/secretStore';
import { SecretsList } from './SecretsList';

const item = (over: Partial<SecretListing> = {}): SecretListing => ({
  userId: 'u1', workspaceId: 'w1', origin: 'https://api.test', name: 'token', updatedAt: 1, ...over,
});

describe('SecretsList', () => {
  it('renders nothing when there are no secrets', () => {
    const { container } = render(<SecretsList items={[]} workspaceNames={{}} onRemove={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows each secret once, with its workspace, and says "Another workspace" when the name is unknown', () => {
    render(<SecretsList items={[item(), item({ name: 'api_key', workspaceId: 'w9' })]} workspaceNames={{ w1: 'Acme' }} onRemove={vi.fn()} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Another workspace')).toBeInTheDocument();
  });

  it('removes the secret that was chosen', async () => {
    const onRemove = vi.fn();
    const target = item({ name: 'api_key' });
    render(<SecretsList items={[item(), target]} workspaceNames={{}} onRemove={onRemove} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove secret api_key for https://api.test' }));
    expect(onRemove).toHaveBeenCalledWith(target);
  });
});
