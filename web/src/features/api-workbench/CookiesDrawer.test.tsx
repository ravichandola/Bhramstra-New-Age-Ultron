import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { StoredCookie } from '@bhramastra/api-core';
import { CookiesDrawer } from './CookiesDrawer';

const sampleCookie: StoredCookie = {
  name: 'sid',
  value: 'canary-cookie-value-42',
  domain: 'api.test',
  hostOnly: true,
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
  expiresAt: null,
  createdAt: 1,
};

describe('CookiesDrawer', () => {
  it('masks cookie values until revealed, deletes one, and clears all', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onClearAll = vi.fn();
    render(
      <CookiesDrawer
        profileName="Development"
        cookies={[sampleCookie]}
        onDelete={onDelete}
        onClearAll={onClearAll}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('••••••••')).toBeInTheDocument();
    expect(screen.queryByText('canary-cookie-value-42')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show value for sid (api.test/)' }));
    expect(screen.getByText('canary-cookie-value-42')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide value for sid (api.test/)' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Hide value for sid (api.test/)' }));
    expect(screen.queryByText('canary-cookie-value-42')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete cookie sid (api.test/)' }));
    expect(onDelete).toHaveBeenCalledWith(sampleCookie);

    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onClearAll).toHaveBeenCalledOnce();
  });
});
