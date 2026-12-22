import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SavedRequestsPanel } from './SavedRequestsPanel';
import { emptyTree } from './savedTestKit';

const tree = {
  folders: [
    { id: 'shop', parentId: null, name: 'Shop' },
    { id: 'orders', parentId: 'shop', name: 'Orders' },
  ],
  requests: [
    { id: 'r1', folderId: 'shop', name: 'List items', method: 'GET', revision: 1, updatedAt: 't', updatedByName: null },
    { id: 'r2', folderId: 'orders', name: 'Create order', method: 'POST', revision: 3, updatedAt: 't', updatedByName: null },
  ],
};
const state = (over: object = {}) => ({ data: tree, error: null, stale: false, reload: vi.fn(), ...over });

describe('saved requests panel', () => {
  it('shows collections, folders and requests with their methods in a named landmark', () => {
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    const nav = within(screen.getByRole('navigation', { name: 'Saved requests' }));
    expect(nav.getByRole('button', { name: 'Shop' })).toHaveAttribute('aria-expanded', 'true');
    expect(nav.getByRole('button', { name: 'Orders' })).toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'GET List items' })).toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'POST Create order' })).toBeInTheDocument();
  });

  it('shows the colored method badge once when an imported request already includes it in its name', () => {
    const importedTree = { ...tree, requests: [{ ...tree.requests[0]!, method: 'POST', name: 'POST /pet' }] };
    render(<SavedRequestsPanel state={state({ data: importedTree })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    const row = screen.getByRole('button', { name: 'POST /pet' });
    expect(row).toBeInTheDocument();
    expect(within(row).getByText('POST')).toHaveClass('text-wb-method-post');
    expect(within(row).getByText('/pet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'POST POST /pet' })).not.toBeInTheDocument();
  });

  it('opens a request, marks the open one, and collapses a folder', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<SavedRequestsPanel state={state()} openId="r2" onOpen={onOpen} onNew={vi.fn()} onAction={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'POST Create order' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'GET List items' })).not.toHaveAttribute('aria-current');
    await user.click(screen.getByRole('button', { name: 'GET List items' }));
    expect(onOpen).toHaveBeenCalledWith('r1');

    await user.click(screen.getByRole('button', { name: 'Shop' }));
    expect(screen.getByRole('button', { name: 'Shop' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'GET List items' })).not.toBeInTheDocument();
  });

  it('starts a new request', async () => {
    const onNew = vi.fn();
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={onNew} onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'New request' }));
    expect(onNew).toHaveBeenCalled();
  });

  it('says what to do when nothing is saved, while loading, and when loading failed', async () => {
    const { rerender } = render(<SavedRequestsPanel state={state({ data: emptyTree })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    expect(screen.getByText(/Nothing saved yet/)).toBeInTheDocument();
    rerender(<SavedRequestsPanel state={state({ data: null })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    expect(screen.getByText('Loading saved requests…')).toBeInTheDocument();
    const reload = vi.fn();
    rerender(<SavedRequestsPanel state={state({ data: null, error: 'The server is missing the workspace update.', reload })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    expect(screen.getByText(/missing the workspace update/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });

  it('offers each action in a menu named after its row, and says which row it is for', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={onAction} />);

    await user.click(screen.getByRole('button', { name: 'Actions for List items' }));
    for (const name of ['Rename', 'Duplicate', 'Move to…', 'Delete']) expect(screen.getByRole('menuitem', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'duplicate-request', request: expect.objectContaining({ id: 'r1' }) });

    await user.click(screen.getByRole('button', { name: 'Actions for Orders' }));
    await user.click(screen.getByRole('menuitem', { name: 'New folder inside' }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'new-folder', folder: expect.objectContaining({ id: 'orders', depth: 2 }) });

    await user.click(screen.getByRole('button', { name: 'New collection' }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'new-collection' });
  });

  it('does not offer a folder inside a folder that is already 6 levels deep', async () => {
    const user = userEvent.setup();
    const folders = Array.from({ length: 6 }, (_, i) => ({ id: `d${i}`, parentId: i ? `d${i - 1}` : null, name: `Level ${i + 1}` }));
    render(<SavedRequestsPanel state={state({ data: { folders, requests: [] } })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Actions for Level 6' }));
    expect(screen.queryByRole('menuitem', { name: 'New folder inside' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
  });

  it('filters endpoints live by name or method and clears the filter', async () => {
    const user = userEvent.setup();
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={vi.fn()} onAction={vi.fn()} />);

    const input = screen.getByLabelText('Filter endpoints');
    await user.type(input, 'POST');
    expect(screen.getByRole('button', { name: 'POST Create order' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'GET List items' })).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'zzzzz');
    expect(screen.getByText('No matching endpoints.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getByRole('button', { name: 'GET List items' })).toBeInTheDocument();
  });
});
