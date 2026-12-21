import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfilesManagerModal } from './ProfilesManagerModal';
import type { VariableProfile } from './variableProfiles';

const dev: VariableProfile = { id: 'dev', name: 'Development', variables: [{ id: 1, key: 'baseUrl', value: 'https://dev.api.test', enabled: true }] };

// jsdom has no <dialog> modal support.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
});

function setup(profiles: VariableProfile[] = [dev]) {
  const handlers = {
    onClose: vi.fn(), onSelect: vi.fn(), onCreate: vi.fn((name: string) => ({ id: 'new', name, variables: [] })),
    onRename: vi.fn(), onDuplicate: vi.fn(() => null), onDelete: vi.fn(), onChangeVariables: vi.fn(),
  };
  render(<ProfilesManagerModal open profiles={profiles} activeId={profiles[0]?.id ?? null} {...handlers} />);
  return { ...handlers, user: userEvent.setup() };
}

describe('ProfilesManagerModal', () => {
  it('shows the selected profile and edits its name and variables', async () => {
    const { user, onRename, onChangeVariables } = setup();
    expect(screen.getByLabelText('Profile name')).toHaveValue('Development');
    await user.type(screen.getByLabelText('Profile name'), '!');
    expect(onRename).toHaveBeenLastCalledWith('dev', 'Development!');
    await user.type(screen.getByLabelText('Profile variable 1 value'), 'x');
    expect(onChangeVariables).toHaveBeenLastCalledWith('dev', [{ id: 1, key: 'baseUrl', value: 'https://dev.api.testx', enabled: true }]);
  });

  it('creates a profile, and invites the first one when there are none', async () => {
    const { user, onCreate } = setup([]);
    expect(screen.getByText('Create your first profile')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /New profile/ }));
    expect(onCreate).toHaveBeenCalledWith('New profile');
  });

  it('deletes the selected profile', async () => {
    const { user, onDelete } = setup();
    await user.click(screen.getByRole('button', { name: 'Delete profile' }));
    expect(onDelete).toHaveBeenCalledWith('dev');
  });

  it('closes from the close button', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Close profiles' }));
    expect(onClose).toHaveBeenCalled();
  });
});
