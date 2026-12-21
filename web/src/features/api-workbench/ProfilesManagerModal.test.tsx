import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfilesManagerModal } from './ProfilesManagerModal';
import type { VariableProfile } from './variableProfiles';

const dev: VariableProfile = { id: 'dev', name: 'Development', variables: [{ id: 1, key: 'baseUrl', value: 'https://dev.api.test', enabled: true }] };

// jsdom has no <dialog> modal support.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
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

  it('asks for confirmation before deleting the selected profile', async () => {
    const { user, onDelete } = setup();
    await user.click(screen.getByRole('button', { name: 'Delete profile' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Delete "Development"?' });
    expect(confirmDialog).toHaveTextContent('This cannot be undone.');
    expect(confirmDialog).toHaveTextContent('1 variable');
    expect(within(confirmDialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(onDelete).not.toHaveBeenCalled();

    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Profiles' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete profile' }));
    const reopened = await screen.findByRole('alertdialog', { name: 'Delete "Development"?' });
    await user.click(within(reopened).getByRole('button', { name: 'Delete profile' }));
    expect(onDelete).toHaveBeenCalledWith('dev');
  });

  it('omits the variable count when deleting an empty profile and moves focus to New profile when deleting the last one', async () => {
    const user = userEvent.setup();
    const empty: VariableProfile = { id: 'e1', name: 'Empty', variables: [] };
    const handlers = {
      onClose: vi.fn(), onSelect: vi.fn(), onCreate: vi.fn((name: string) => ({ id: 'new', name, variables: [] })),
      onRename: vi.fn(), onDuplicate: vi.fn(() => null), onDelete: vi.fn(), onChangeVariables: vi.fn(),
    };
    const { rerender } = render(<ProfilesManagerModal open profiles={[empty]} activeId={null} {...handlers} />);
    await user.click(screen.getByRole('button', { name: 'Delete profile' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Delete "Empty"?' });
    expect(confirmDialog).not.toHaveTextContent('variable');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete profile' }));
    expect(handlers.onDelete).toHaveBeenCalledWith('e1');
    rerender(<ProfilesManagerModal open profiles={[]} activeId={null} {...handlers} />);
    expect(screen.getByRole('button', { name: /New profile/ })).toHaveFocus();
  });

  it('closes the confirmation dialog on close event without closing the Profiles modal', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Delete profile' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Delete "Development"?' });
    confirmDialog.dispatchEvent(new Event('close'));
    expect(await screen.findByRole('dialog', { name: 'Profiles' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('prevents empty or whitespace-only profile names and restores the saved name on blur', async () => {
    const { user, onRename } = setup();
    const input = screen.getByLabelText('Profile name');
    await user.clear(input);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Profile name cannot be empty.');
    expect(onRename).not.toHaveBeenCalled();

    await user.type(input, '   ');
    expect(onRename).not.toHaveBeenCalled();

    await user.tab();
    expect(input).toHaveValue('Development');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'Staging');
    expect(onRename).toHaveBeenLastCalledWith('dev', 'Staging');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('closes from the close button', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Close profiles' }));
    expect(onClose).toHaveBeenCalled();
  });
});
