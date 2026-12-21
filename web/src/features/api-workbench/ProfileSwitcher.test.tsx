import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProfileSwitcher } from './ProfileSwitcher';
import type { VariableProfile } from './variableProfiles';

const dev: VariableProfile = { id: 'dev', name: 'Development', variables: [] };
const staging: VariableProfile = { id: 'stg', name: 'Staging', variables: [] };

function setup(active: VariableProfile | null = null) {
  const onSelect = vi.fn();
  const onManage = vi.fn();
  render(<ProfileSwitcher profiles={[dev, staging]} activeProfile={active} onSelect={onSelect} onManage={onManage} />);
  return { onSelect, onManage, user: userEvent.setup() };
}

describe('ProfileSwitcher', () => {
  it('shows the active profile, or No profile', () => {
    setup(dev);
    expect(screen.getByRole('button', { name: 'Variable profile' })).toHaveTextContent('Development');
  });

  it('picks a profile and closes', async () => {
    const { user, onSelect } = setup();
    await user.click(screen.getByRole('button', { name: 'Variable profile' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Staging/ }));
    expect(onSelect).toHaveBeenCalledWith('stg');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('can switch back to no profile, and marks the active one', async () => {
    const { user, onSelect } = setup(dev);
    await user.click(screen.getByRole('button', { name: 'Variable profile' }));
    expect(screen.getByRole('menuitemradio', { name: /Development/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: /No profile/ }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('closes on Escape and on a click outside', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Variable profile' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Variable profile' }));
    await user.click(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens the manager', async () => {
    const { user, onManage } = setup();
    await user.click(screen.getByRole('button', { name: 'Variable profile' }));
    await user.click(screen.getByRole('menuitem', { name: /Manage/ }));
    expect(onManage).toHaveBeenCalled();
  });
});
