import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SavedTree } from '../../domain/savedRequests';
import { CommandPalette } from './CommandPalette';

beforeAll(() => {
  // jsdom does not implement modal top-layer methods on HTMLDialogElement.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const sampleTree: SavedTree = {
  folders: [{ id: 'shop', parentId: null, name: 'Shop' }],
  requests: [
    { id: 'r1', folderId: 'shop', name: 'List items', method: 'GET', revision: 1, updatedAt: 't', updatedByName: null },
    { id: 'r2', folderId: 'shop', name: 'Create order', method: 'POST', revision: 2, updatedAt: 't', updatedByName: null },
  ],
};

describe('CommandPalette', () => {
  it('filters saved requests and opens the selected one with Enter', async () => {
    const user = userEvent.setup();
    const onOpenRequest = vi.fn();
    const onClose = vi.fn();
    render(
      <CommandPalette
        open
        tree={sampleTree}
        onClose={onClose}
        onOpenRequest={onOpenRequest}
        onNewRequest={vi.fn()}
        onSave={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Search requests or commands');
    await user.type(input, 'create');
    expect(screen.getByRole('option', { name: /Create order/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /List items/ })).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(onClose).toHaveBeenCalled();
    expect(onOpenRequest).toHaveBeenCalledWith('r2');
  });

  it('wires aria-activedescendant across arrow navigation and clears it when empty', async () => {
    const user = userEvent.setup();
    const onOpenRequest = vi.fn();
    render(
      <CommandPalette
        open
        tree={sampleTree}
        onClose={vi.fn()}
        onOpenRequest={onOpenRequest}
        onNewRequest={vi.fn()}
        onSave={vi.fn()}
      />
    );

    const input = screen.getByRole('combobox', { name: 'Search requests or commands' });
    const listbox = screen.getByRole('listbox', { name: 'Matching requests and commands' });
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveAttribute('aria-autocomplete', 'list');
    expect(input).toHaveAttribute('aria-controls', listbox.id);

    const options = screen.getAllByRole('option');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    expect(options[1]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowUp}');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onOpenRequest).toHaveBeenCalledWith('r2');

    await user.type(input, 'zzzzzz');
    expect(input).not.toHaveAttribute('aria-activedescendant');
  });

  it('triggers quick actions like New request and handles empty search results', async () => {
    const user = userEvent.setup();
    const onNewRequest = vi.fn();
    render(
      <CommandPalette
        open
        tree={sampleTree}
        onClose={vi.fn()}
        onOpenRequest={vi.fn()}
        onNewRequest={onNewRequest}
        onSave={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Search requests or commands');
    await user.type(input, 'zzzzzz');
    expect(screen.getByText('No matching requests or commands.')).toBeInTheDocument();

    await user.clear(input);
    await user.click(screen.getByRole('option', { name: /New request/ }));
    expect(onNewRequest).toHaveBeenCalled();
  });
});
