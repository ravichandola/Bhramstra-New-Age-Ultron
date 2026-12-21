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
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={vi.fn()} />);
    const nav = within(screen.getByRole('navigation', { name: 'Saved requests' }));
    expect(nav.getByRole('button', { name: /Shop/ })).toHaveAttribute('aria-expanded', 'true');
    expect(nav.getByRole('button', { name: /Orders/ })).toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'GET List items' })).toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'POST Create order' })).toBeInTheDocument();
  });

  it('opens a request, marks the open one, and collapses a folder', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<SavedRequestsPanel state={state()} openId="r2" onOpen={onOpen} onNew={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'POST Create order' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'GET List items' })).not.toHaveAttribute('aria-current');
    await user.click(screen.getByRole('button', { name: 'GET List items' }));
    expect(onOpen).toHaveBeenCalledWith('r1');

    await user.click(screen.getByRole('button', { name: /Shop/ }));
    expect(screen.getByRole('button', { name: /Shop/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'GET List items' })).not.toBeInTheDocument();
  });

  it('starts a new request', async () => {
    const onNew = vi.fn();
    render(<SavedRequestsPanel state={state()} openId={null} onOpen={vi.fn()} onNew={onNew} />);
    await userEvent.click(screen.getByRole('button', { name: 'New request' }));
    expect(onNew).toHaveBeenCalled();
  });

  it('says what to do when nothing is saved, while loading, and when loading failed', async () => {
    const { rerender } = render(<SavedRequestsPanel state={state({ data: emptyTree })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByText(/Nothing saved yet/)).toBeInTheDocument();
    rerender(<SavedRequestsPanel state={state({ data: null })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByText('Loading saved requests…')).toBeInTheDocument();
    const reload = vi.fn();
    rerender(<SavedRequestsPanel state={state({ data: null, error: 'The server is missing the workspace update.', reload })} openId={null} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByText(/missing the workspace update/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(reload).toHaveBeenCalled();
  });
});
