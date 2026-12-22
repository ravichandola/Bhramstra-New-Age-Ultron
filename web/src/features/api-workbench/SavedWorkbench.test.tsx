import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Services, WorkbenchConnection } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { FeedbackProvider } from '../../shared/feedback';
import { clearDirty } from '../../shared/leaveGuard';
import { SavedWorkbench } from './SavedWorkbench';
import { content, emptyTree, fakeRepository, opened, renderWithServices, sampleTree } from './savedTestKit';
import { IDLE, type SendState } from './sendState';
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

  it('keeps unsaved edits in their tab when opening a new tab, and asks before closing a dirty tab', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/edited');

    await user.click(screen.getByRole('button', { name: 'New request' }));
    expect(screen.getByLabelText('Request URL')).toHaveValue('');
    expect(screen.getByRole('heading', { name: 'New request' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /List items/ }));
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/edited');

    await user.click(screen.getByRole('button', { name: 'Close List items' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/edited');

    await user.click(screen.getByRole('button', { name: 'Close List items' }));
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

  describe('when someone saved first', () => {
    const theirs = () => opened({ revision: 2, headRevision: 2, createdByName: 'Meera Nair', content: content('https://api.test/theirs') });

    async function conflicted() {
      const user = userEvent.setup();
      const repo = show();
      repo.save.mockResolvedValueOnce({ status: 'conflict', head: theirs() } as never);
      await user.click(await screen.findByRole('button', { name: 'GET List items' }));
      await setUrl(user, 'https://api.test/mine');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText(/Meera Nair saved a newer version/);
      return { user, repo };
    }

    it('says who saved, what they changed, and keeps the draft', async () => {
      await conflicted();
      expect(screen.getByRole('list', { name: 'What changed in their version' })).toHaveTextContent('URL changed');
      expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/mine');
    });

    it('loads their version and drops the draft', async () => {
      const { user } = await conflicted();
      await user.click(screen.getByRole('button', { name: 'Load their version' }));
      expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/theirs');
      expect(screen.getByText('Revision 2')).toBeInTheDocument();
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
      expect(screen.queryByText(/saved a newer version/)).not.toBeInTheDocument();
    });

    it('saves mine as the revision after theirs', async () => {
      const { user, repo } = await conflicted();
      await user.click(screen.getByRole('button', { name: 'Save mine as new revision' }));
      await waitFor(() => expect(repo.save).toHaveBeenLastCalledWith('w1', 'r1', expect.anything(), 2));
      expect(await screen.findByText('Revision 3')).toBeInTheDocument();
      expect(screen.queryByText(/saved a newer version/)).not.toBeInTheDocument();
      expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/mine');
    });

    it('shows the next conflict when someone saved again meanwhile', async () => {
      const { user, repo } = await conflicted();
      repo.save.mockResolvedValueOnce({ status: 'conflict', head: opened({ revision: 3, headRevision: 3, createdByName: 'Kiran Rao' }) } as never);
      await user.click(screen.getByRole('button', { name: 'Save mine as new revision' }));
      expect(await screen.findByText(/Kiran Rao saved a newer version/)).toBeInTheDocument();
    });

    it('saves mine as a copy and leaves their version alone', async () => {
      const { user, repo } = await conflicted();
      await user.click(screen.getByRole('button', { name: 'Save mine as a copy' }));
      await user.click(await screen.findByRole('button', { name: 'Save request' }));
      await waitFor(() => expect(repo.create).toHaveBeenCalled());
      expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('cannot load their version when this Console cannot read it', async () => {
      const user = userEvent.setup();
      const repo = show();
      repo.save.mockResolvedValueOnce({ status: 'conflict', head: opened({ revision: 2, headRevision: 2, content: null }) } as never);
      await user.click(await screen.findByRole('button', { name: 'GET List items' }));
      await setUrl(user, 'https://api.test/mine');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('button', { name: 'Load their version' })).toBeDisabled();
      expect(screen.getByText(/saved by a newer Console, so it cannot be shown/)).toBeInTheDocument();
    });
  });

  it('opens a request this Console cannot read as read-only and blocks restoring over it', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.open.mockResolvedValue(opened({ revision: 2, headRevision: 2, content: null }));
    repo.revisions.mockResolvedValue([
      { revision: 2, contentHash: 'h2', bytes: 100, createdAt: '2026-12-21T10:00:00Z', createdByName: 'Asha Rao' },
      { revision: 1, contentHash: 'h1', bytes: 100, createdAt: '2026-12-21T09:00:00Z', createdByName: 'Asha Rao' },
    ]);
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    expect(await screen.findByText(/saved by a newer Console/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByLabelText('Request URL')).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'History' }));
    const list = await screen.findByRole('list', { name: 'Revisions' });
    expect(within(list).getByText('Revision 1')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Restore revision 1' }));
    expect(await screen.findByText('This request was saved by a newer Console and cannot be edited here.')).toBeInTheDocument();
  });

  it('detaches the draft as unsaved when saving a request deleted by someone else', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.save.mockRejectedValueOnce(Object.assign(new Error('That saved request no longer exists.'), { code: 'P0002' }));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await setUrl(user, 'https://api.test/still-here');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/deleted by someone else/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New request' })).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/still-here');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('dialog', { name: 'Save request' })).toBeInTheDocument();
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

describe('saved workbench: managing requests and folders', () => {
  async function menu(user: ReturnType<typeof userEvent.setup>, row: string, item: string) {
    await user.click(await screen.findByRole('button', { name: `Actions for ${row}` }));
    await user.click(screen.getByRole('menuitem', { name: item }));
  }

  it('renames a request, and the open request shows the new name', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await menu(user, 'List items', 'Rename');
    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Get items');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(repo.rename).toHaveBeenCalledWith('w1', 'r1', 'Get items'));
    expect(await screen.findByRole('heading', { name: 'Get items' })).toBeInTheDocument();
  });

  it('duplicates with a free name, and moves to another folder', async () => {
    const user = userEvent.setup();
    const tree = { folders: [...sampleTree.folders, { id: 'f2', parentId: null, name: 'Admin' }], requests: sampleTree.requests };
    const repo = show(fakeRepository(tree));
    await menu(user, 'List items', 'Duplicate');
    expect(await screen.findByLabelText('Name of the copy')).toHaveValue('List items copy');
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(repo.duplicate).toHaveBeenCalledWith('w1', 'r1', 'List items copy'));

    await menu(user, 'List items', 'Move to…');
    await user.selectOptions(await screen.findByLabelText('Folder'), 'f2');
    await user.click(screen.getByRole('button', { name: 'Move request' }));
    await waitFor(() => expect(repo.move).toHaveBeenCalledWith('w1', 'r1', 'f2'));
  });

  it('creates a collection and a folder, and renames a folder', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'New collection' }));
    await user.type(await screen.findByLabelText('Collection name'), 'Admin');
    await user.click(screen.getByRole('button', { name: 'Create collection' }));
    await waitFor(() => expect(repo.createFolder).toHaveBeenCalledWith('w1', null, 'Admin'));

    await menu(user, 'Shop', 'New folder inside');
    await user.type(await screen.findByLabelText('Folder name'), 'Orders');
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    await waitFor(() => expect(repo.createFolder).toHaveBeenCalledWith('w1', 'f1', 'Orders'));

    await menu(user, 'Shop', 'Rename');
    const field = await screen.findByLabelText('Folder name');
    await user.clear(field);
    await user.type(field, 'Store');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(repo.renameFolder).toHaveBeenCalledWith('w1', 'f1', 'Store'));
  });

  it('asks before deleting a request, and keeps the open draft, unsaved, when it was the open one', async () => {
    const user = userEvent.setup();
    const repo = show();
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await menu(user, 'List items', 'Delete');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(repo.remove).not.toHaveBeenCalled();

    await menu(user, 'List items', 'Delete');
    expect(await screen.findByText('Delete "List items"?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete request' }));
    await waitFor(() => expect(repo.remove).toHaveBeenCalledWith('w1', 'r1'));
    expect(await screen.findByText(/Your draft is still open, unsaved/)).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/items');
    expect(screen.getByRole('heading', { name: 'New request' })).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('says how many requests go with a folder before deleting it', async () => {
    const user = userEvent.setup();
    const repo = show();
    await menu(user, 'Shop', 'Delete');
    expect(await screen.findByText('Delete "Shop" and 1 request?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete folder' }));
    await waitFor(() => expect(repo.deleteFolder).toHaveBeenCalledWith('w1', 'f1'));
  });

  it('shows the error and keeps the drawer when an action fails', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.rename.mockRejectedValue(new Error('That saved request no longer exists.'));
    await menu(user, 'List items', 'Rename');
    await user.click(await screen.findByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('That saved request no longer exists.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Rename request' })).toBeInTheDocument();
  });
});

describe('saved workbench: revision history', () => {
  const rev = (revision: number, by: string | null = 'Asha Rao') => ({ revision, contentHash: `h${revision}`, bytes: 900, createdAt: '2026-12-21T09:00:00Z', createdByName: by });

  it('lists revisions with the current one marked, and restores an old one as unsaved changes', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.open.mockImplementation(async (_w: string, _id: string, revision?: number) =>
      revision === 1 ? opened({ revision: 1, headRevision: 2, content: content('https://api.test/old') }) : opened({ revision: 2, headRevision: 2, content: content('https://api.test/items') }));
    repo.revisions.mockResolvedValue([rev(2), rev(1, null)]);
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await user.click(await screen.findByRole('button', { name: 'History' }));

    const list = await screen.findByRole('list', { name: 'Revisions' });
    expect(within(list).getByText('Current')).toBeInTheDocument();
    expect(within(list).getByText(/Someone who left/)).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Restore revision 2' })).not.toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: 'Restore revision 1' }));
    await waitFor(() => expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/old'));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(repo.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('list', { name: 'Revisions' })).not.toBeInTheDocument();
  });

  it('warns when restoring would replace unsaved changes, and shows a load error', async () => {
    const user = userEvent.setup();
    const repo = show();
    repo.revisions.mockRejectedValueOnce(new Error('Could not load the history.'));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    const url = await screen.findByLabelText('Request URL');
    await user.type(url, 'x');
    await user.click(screen.getByRole('button', { name: 'History' }));
    expect(await screen.findByText('Could not load the history.')).toBeInTheDocument();
    expect(screen.getByText('Restoring replaces the changes you have not saved.')).toBeInTheDocument();
  });

  it('pages older revisions when a full page came back', async () => {
    const user = userEvent.setup();
    const repo = show();
    const first = Array.from({ length: 50 }, (_, i) => rev(120 - i));
    repo.revisions.mockResolvedValueOnce(first).mockResolvedValueOnce([rev(70)]);
    repo.open.mockResolvedValue(opened({ revision: 120, headRevision: 120 }));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await user.click(await screen.findByRole('button', { name: 'History' }));
    await user.click(await screen.findByRole('button', { name: 'Show older revisions' }));
    await waitFor(() => expect(repo.revisions).toHaveBeenLastCalledWith('w1', 'r1', 71));
    expect(await screen.findByText('Revision 70')).toBeInTheDocument();
  });
});

describe('saved workbench: answers that arrive late', () => {
  it('keeps the request that is open when a save of the previous one finishes later', async () => {
    const user = userEvent.setup();
    const repo = show(fakeRepository({
      folders: sampleTree.folders,
      requests: [...sampleTree.requests, { id: 'r2', folderId: 'f1', name: 'Other', method: 'GET', revision: 1, updatedAt: '2026-12-21T00:00:00Z', updatedByName: null }],
    }));
    let finish!: (value: never) => void;
    repo.save.mockReturnValueOnce(new Promise((resolve) => { finish = resolve as never; }) as never);
    repo.open.mockImplementation(async (_w: string, id: string) => (id === 'r2' ? opened({ id: 'r2', name: 'Other', content: content('https://api.test/other') }) : opened()));
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'GET Other' }));
    await screen.findByRole('heading', { name: 'Other' });

    await act(async () => finish({ status: 'saved', request: opened({ revision: 2, headRevision: 2 }) } as never));
    expect(screen.getByRole('heading', { name: 'Other' })).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/other');
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('keeps a typed secret on the page after the first save', async () => {
    const user = userEvent.setup();
    show(fakeRepository(emptyTree));
    await screen.findByText(/Nothing saved yet/);
    await setUrl(user, 'https://api.test/items');
    await user.click(screen.getByRole('tab', { name: /Variables/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Variable\)/ }));
    await user.type(screen.getByLabelText('Variable 1 name'), 'token');
    await user.type(screen.getByLabelText('Variable 1 value'), 'eyJsecret');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.type(await screen.findByLabelText('Name'), 'Items');
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    await screen.findByRole('heading', { name: 'Items' });
    expect(screen.getByLabelText('Variable 1 value')).toHaveValue('eyJsecret');
  });
});

describe('saved workbench: overflow menu and recent history', () => {
  it('exposes extension check, History and Save as inside the overflow menu', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    const check = vi.fn(async () => 'ready' as const);
    const services = {
      savedRequests: repo,
      workbenchConnection: {
        check,
        send: vi.fn(),
        secretStatus: vi.fn(),
        openSecretSetup: vi.fn(),
        oauthStatus: vi.fn(),
        oauthStart: vi.fn(),
        oauthClear: vi.fn(),
      } satisfies WorkbenchConnection,
    } as unknown as Services;
    renderWithServicesAndExtra(<SavedWorkbench workspaceId="w1" userId="u1" send={send} />, services);

    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await screen.findByRole('heading', { name: 'List items' });

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: 'Check extension' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'History' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Save as…' })).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: 'Check extension' }));
    await waitFor(() => expect(check).toHaveBeenCalledWith('u1', 'w1'));

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Extension ready' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Save as…' }));
    expect(await screen.findByRole('dialog', { name: 'Save request' })).toBeInTheDocument();
  });

  it('keeps Import in the overflow menu when no request is open and opens History from the menu when available', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    repo.revisions.mockResolvedValue([{ revision: 1, contentHash: 'h1', bytes: 100, createdAt: '2026-12-21T09:00:00Z', createdByName: 'Asha Rao' }]);
    show(repo);
    await screen.findByRole('button', { name: 'GET List items' });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: 'Import…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Check extension' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'History' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'GET List items' }));
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Check extension' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'History' }));
    expect(await screen.findByRole('list', { name: 'Revisions' })).toBeInTheDocument();
  });

  it('does not overwrite the captured Recent snapshot if send.send() declines a duplicate call', async () => {
    const user = userEvent.setup();
    const sendFn = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const makeSend = (state: SendState): WorkbenchSend => ({
      available: true, state, elapsedMs: null, busy: false, send: sendFn, cancel: vi.fn(), reset: vi.fn(),
    });
    const services = { savedRequests: fakeRepository(sampleTree) } as unknown as Services;
    const { rerender } = renderWithServicesAndExtra(<SavedWorkbench workspaceId="w1" send={makeSend(IDLE)} />, services);
    await setUrl(user, 'https://api.test/first');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await setUrl(user, 'https://api.test/second');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(sendFn).toHaveBeenCalledTimes(2);

    rerender(
      <ServicesProvider services={services}>
        <FeedbackProvider>
          <SavedWorkbench workspaceId="w1" send={makeSend({ ...IDLE, phase: 'done', result: { outcome: 'response', status: 200, truncated: false } })} />
        </FeedbackProvider>
      </ServicesProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Recent' }));
    expect(await screen.findByRole('button', { name: /GET.*api\.test\/first/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /GET.*api\.test\/second/ })).not.toBeInTheDocument();
  });

  it('records the draft that was actually sent and restores all its fields from Recent', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    const sendFn = vi.fn();
    const makeSend = (state: SendState, busy = false): WorkbenchSend => ({
      available: true, state, elapsedMs: null, busy, send: sendFn, cancel: vi.fn(), reset: vi.fn(),
    });
    const services = { savedRequests: repo } as unknown as Services;
    const { rerender } = renderWithServicesAndExtra(
      <SavedWorkbench workspaceId="w1" send={makeSend(IDLE)} />,
      services,
    );

    // Draft Request A with method, query, header, variable and raw JSON body.
    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await setUrl(user, 'https://api.test/orders');
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Parameter\)/ }));
    await user.type(screen.getByLabelText('Parameter 1 name'), 'mode');
    await user.type(screen.getByLabelText('Parameter 1 value'), 'fast');
    await user.click(screen.getByRole('tab', { name: /Headers/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Header\)/ }));
    await user.type(screen.getByLabelText('Header 1 name'), 'X-Order');
    await user.type(screen.getByLabelText('Header 1 value'), '42');
    await user.click(screen.getByRole('tab', { name: /Variables/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Variable\)/ }));
    await user.type(screen.getByLabelText('Variable 1 name'), 'env');
    await user.type(screen.getByLabelText('Variable 1 value'), 'qa');
    await user.click(screen.getByRole('tab', { name: /Body/ }));
    await user.selectOptions(screen.getByLabelText('Body format'), 'raw');
    await user.click(screen.getByLabelText('Body text'));
    await user.paste('{"a":1}');

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(sendFn).toHaveBeenCalledOnce();

    // While Request A is in flight, switch the editor to a different saved request (Request B).
    rerender(
      <ServicesProvider services={services}>
        <FeedbackProvider>
          <SavedWorkbench workspaceId="w1" send={makeSend({ ...IDLE, phase: 'sending' }, true)} />
        </FeedbackProvider>
      </ServicesProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'GET List items' }));
    await waitFor(() => expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/items'));
    expect(screen.getByRole('heading', { name: 'List items' })).toBeInTheDocument();

    // Now Request A finishes: Recent must record POST /orders, not GET /items.
    rerender(
      <ServicesProvider services={services}>
        <FeedbackProvider>
          <SavedWorkbench workspaceId="w1" send={makeSend({ ...IDLE, phase: 'done', result: { outcome: 'response', status: 201, truncated: false } })} />
        </FeedbackProvider>
      </ServicesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Recent' }));
    const recentBtn = await screen.findByRole('button', { name: /POST.*api\.test\/orders/ });
    expect(screen.queryByRole('button', { name: /GET.*api\.test\/items/ })).not.toBeInTheDocument();

    // Clicking Recent opens the snapshot in a tab (keeping unsaved tabs intact).
    await user.click(recentBtn);
    await waitFor(() => expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/orders'));
    expect(screen.getByLabelText('Method')).toHaveValue('POST');
    expect(screen.getByRole('heading', { name: 'New request' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Params/ }));
    expect(screen.getByLabelText('Parameter 1 name')).toHaveValue('mode');
    expect(screen.getByLabelText('Parameter 1 value')).toHaveValue('fast');

    await user.click(screen.getByRole('tab', { name: /Headers/ }));
    expect(screen.getByLabelText('Header 1 name')).toHaveValue('X-Order');
    expect(screen.getByLabelText('Header 1 value')).toHaveValue('42');

    await user.click(screen.getByRole('tab', { name: /Variables/ }));
    expect(screen.getByLabelText('Variable 1 name')).toHaveValue('env');
    expect(screen.getByLabelText('Variable 1 value')).toHaveValue('qa');

    await user.click(screen.getByRole('tab', { name: /Body/ }));
    expect(screen.getByLabelText('Body text')).toHaveValue('{"a":1}');
  });

  it('restores multiple tabs on mount, marks deleted/changed requests, and never writes token secrets to localStorage', async () => {
    const key = 'bhramastra:workbench:tabs:u-restore:w-restore';
    const canary = 'super-secret-token-canary-42';
    window.localStorage.setItem(key, JSON.stringify({
      version: 1,
      activeId: 'tab-b',
      tabs: [
        {
          id: 'tab-a',
          requestId: 'r-gone',
          baseRevision: 1,
          title: 'Deleted API',
          dirty: true,
          draft: {
            method: 'GET', url: 'https://api.test/a', query: [], headers: [],
            variables: [{ id: 1, key: 'token', value: canary, enabled: true }],
            auth: { type: 'none' }, bodyKind: 'none', mime: 'application/json', text: '',
            multipartParts: [], binaryFileRef: '', binaryContentType: '',
            followRedirects: false, maxRedirects: 0, allowDowngrade: false,
          },
        },
        {
          id: 'tab-b',
          requestId: 'r1',
          baseRevision: 1,
          title: 'List items',
          dirty: true,
          draft: {
            method: 'GET', url: 'https://api.test/b', query: [], headers: [], variables: [],
            auth: { type: 'none' }, bodyKind: 'none', mime: 'application/json', text: '',
            multipartParts: [], binaryFileRef: '', binaryContentType: '',
            followRedirects: false, maxRedirects: 0, allowDowngrade: false,
          },
        },
      ],
    }));
    const repo = fakeRepository({
      folders: sampleTree.folders,
      requests: [{ ...sampleTree.requests[0]!, revision: 2 }],
    });
    const user = userEvent.setup();
    renderWithServices(<SavedWorkbench workspaceId="w-restore" userId="u-restore" send={send} />, repo);
    expect(await screen.findByText(/Restored your unsaved work/)).toBeInTheDocument();
    expect(screen.getByText(/Deleted API was deleted by someone else/)).toBeInTheDocument();
    expect(screen.getByText(/List items changed by someone else/)).toBeInTheDocument();
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/b');

    await user.click(screen.getByRole('tab', { name: /Deleted API/ }));
    expect(screen.getByLabelText('Request URL')).toHaveValue('https://api.test/a');
    await user.click(screen.getByRole('tab', { name: /Variables/ }));
    expect(screen.getByLabelText('Variable 1 value')).toHaveValue('');
    await waitFor(() => {
      expect(window.localStorage.getItem(key) ?? '').not.toContain(canary);
    }, { timeout: 1500 });
    window.localStorage.removeItem(key);
  });

  it('exports a collection as Postman v2.1 JSON from the folder menu', async () => {
    const user = userEvent.setup();
    const repo = show();
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      await user.click(await screen.findByRole('button', { name: 'Actions for Shop' }));
      await user.click(screen.getByRole('menuitem', { name: 'Export…' }));
      await user.click(await screen.findByRole('button', { name: 'Export JSON' }));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());
      expect(click).toHaveBeenCalledOnce();
      expect(repo.open).toHaveBeenCalledWith('w1', 'r1');
      expect(await screen.findByText(/Exported 1 request as Postman v2\.1 JSON/)).toBeInTheDocument();
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
      click.mockRestore();
    }
  });

  it('links to a distraction-free separate tab and offers Back to Console in standalone mode', async () => {
    const user = userEvent.setup();
    show();
    const link = await screen.findByRole('link', { name: 'Open API Workbench in new tab' });
    expect(link).toHaveAttribute('href', '#/workbench?focus=1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    cleanup();
    const onExit = vi.fn();
    const { container } = renderWithServicesAndExtra(
      <SavedWorkbench
        workspaceId="w1"
        send={{ available: true, state: IDLE, elapsedMs: null, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn() }}
        standalone
        onExitStandalone={onExit}
      />,
      { savedRequests: fakeRepository(sampleTree) } as unknown as Services,
    );
    expect(container.querySelector('[data-wb-focus="true"]')).toBeInTheDocument();
    expect(container.querySelector('.wb-focus-beam')).toBeInTheDocument();
    const splash = screen.getByRole('status', { name: 'Launching API Workbench' });
    await user.click(splash);
    expect(screen.queryByRole('status', { name: 'Launching API Workbench' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open API Workbench in new tab' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to Console' }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});

function renderWithServicesAndExtra(ui: ReactNode, services: Services) {
  return render(<ServicesProvider services={services}><FeedbackProvider>{ui}</FeedbackProvider></ServicesProvider>);
}

