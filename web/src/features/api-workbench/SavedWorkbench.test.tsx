import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDirty } from '../../shared/leaveGuard';
import { SavedWorkbench } from './SavedWorkbench';
import { content, emptyTree, fakeRepository, opened, renderWithServices, sampleTree } from './savedTestKit';
import { IDLE } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';

const send: WorkbenchSend = {
  available: false, state: IDLE, elapsedMs: null, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn(),
};
const show = (repo = fakeRepository(sampleTree)) => {
  renderWithServices(<SavedWorkbench workspaceId="w1" send={send} />, repo);
  return repo;
};
const setUrl = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
  const field = screen.getByLabelText('Request URL');
  await user.clear(field);
  await user.click(field);
  await user.paste(value);
};

beforeEach(() => clearDirty());

describe('saved workbench: first save', () => {
  it('makes the first collection, then shows the saved request with its revision', async () => {
    const user = userEvent.setup();
    const repo = show(fakeRepository(emptyTree));
    await screen.findByText(/Nothing saved yet/);
    await setUrl(user, 'https://api.test/items');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save request' });
    await user.click(screen.getByLabelText('Name'));
    await user.paste('List items');
    expect(screen.getByLabelText('Collection')).toHaveValue('My requests');
    await user.click(screen.getByRole('button', { name: 'Save request' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(repo.createFolder).toHaveBeenCalledWith('w1', null, 'My requests');
    expect(repo.create).toHaveBeenCalledWith('w1', 'new-folder', 'List items', expect.objectContaining({ format: 1 }));
    expect(await screen.findByRole('heading', { name: 'List items' })).toBeInTheDocument();
    expect(screen.getByText('Revision 1')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('asks for a name before saving and says what is wrong with the draft', async () => {
    const user = userEvent.setup();
    const repo = show(fakeRepository(sampleTree));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Name'));
    await user.paste('Draft');
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    expect(await screen.findByText('Enter a request URL.')).toBeInTheDocument();
    expect(repo.create).not.toHaveBeenCalled();
  });
});

describe('saved workbench: opening and saving again', () => {
  it('opens a saved request into the editor, and Save makes the next revision', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    expect(await screen.findByLabelText('Request URL')).toHaveValue('https://api.test/items');
    expect(screen.getByText('Revision 1')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

    await setUrl(user, 'https://api.test/v2');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(repo.save).toHaveBeenCalledWith('w1', 'r1', expect.objectContaining({ format: 1 }), 1));
    expect(await screen.findByText('Revision 2')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('saves with Ctrl+S', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/v3');
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(repo.save).toHaveBeenCalled());
  });

  it('says nothing was saved when the content is the same', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.save.mockResolvedValue({ status: 'unchanged', request: opened() } as never);
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/other');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('No changes to save')).toBeInTheDocument();
  });

  it('asks before discarding edits when opening another request or starting a new one', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/edited');

    await user.click(screen.getByRole('button', { name: 'New request' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/edited');

    await user.click(screen.getByRole('button', { name: 'New request' }));
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.getByLabelText('Request URL')).toHaveValue(''));
    expect(screen.getByRole('heading', { name: 'New request' })).toBeInTheDocument();
    expect(repo.open).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and shows the error when saving fails', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.save.mockRejectedValue(new Error('Could not reach the server. Check your connection and try again.'));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/v2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Could not reach the server/)).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/v2');
  });

  it('shows a note when someone saved first, and keeps the draft', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.save.mockResolvedValue({ status: 'conflict', head: opened({ revision: 2, headRevision: 2 }) } as never);
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/mine');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Someone saved a newer version/)).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/mine');
  });

  it('opens a request this Console cannot read as read-only', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.open.mockResolvedValue(opened({ content: null }));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    expect(await screen.findByText(/saved by a newer Console/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('shows an error and reloads the list when the request is gone', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.open.mockRejectedValue(new Error('That saved request no longer exists.'));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    expect(await screen.findByText('That saved request no longer exists.')).toBeInTheDocument();
    await waitFor(() => expect(repo.tree).toHaveBeenCalledTimes(2));
  });

  it('offers Save as for a saved request, with the folder list', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await user.click(screen.getByRole('button', { name: 'Save as…' }));
    expect(screen.getByLabelText('Name')).toHaveValue('List items copy');
    expect(screen.getByRole('option', { name: 'Shop' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    await waitFor(() => expect(repo.create).toHaveBeenCalledWith('w1', 'f1', 'List items copy', content()));
    act(() => undefined);
  });

  it('sends on from a saved request, so Send keeps working on what is open', async () => {
    const user = userEvent.setup();
    const sendFn = vi.fn();
    renderWithServices(<SavedWorkbench workspaceId="w1" send={{ ...send, available: true, send: sendFn }} />, fakeRepository(sampleTree));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(sendFn).toHaveBeenCalledWith(expect.objectContaining({ definition: expect.objectContaining({ url: 'https://api.test/items' }) }));
  });
});
