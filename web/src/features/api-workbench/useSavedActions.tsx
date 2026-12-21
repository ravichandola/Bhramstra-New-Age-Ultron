import { useState, type ReactNode } from 'react';
import { useServices } from '../../application/services';
import { containsRequest, copyName, folderOptions, requestCount } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { message } from '../../shared/useLoad';
import { MoveDrawer, NameDrawer } from './NameDrawer';
import type { PanelAction } from './SavedRequestsPanel';
import type { RequestDocument } from './useRequestDocument';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Runs what a row's menu asks for: a drawer for names and moves, a confirmation for deletes. */
export function useSavedActions(workspaceId: string, doc: RequestDocument): { run: (action: PanelAction) => void; dialog: ReactNode } {
  const { savedRequests } = useServices();
  const { confirm, toast } = useFeedback();
  const [pending, setPending] = useState<PanelAction | null>(null);
  const [busy, setBusy] = useState(false);
  const tree = doc.tree.data;

  async function attempt(work: () => Promise<string | void>) {
    setBusy(true);
    try {
      const done = await work();
      if (done) toast(done);
      setPending(null);
    } catch (error) {
      toast(message(error), 'error');
    } finally {
      setBusy(false);
      void doc.tree.reload();
    }
  }

  async function run(action: PanelAction) {
    if (action.kind === 'delete-request') {
      const { request } = action;
      const ok = await confirm({
        title: `Delete "${request.name}"?`,
        text: 'It disappears for everyone in this workspace. Its earlier revisions are kept.',
        confirm: 'Delete request',
        kind: 'danger',
      });
      if (!ok) return;
      await attempt(async () => {
        await savedRequests.remove(workspaceId, request.id);
        if (doc.opened?.id !== request.id) return 'Deleted';
        doc.detach();
        return 'Deleted. Your draft is still open, unsaved.';
      });
      return;
    }
    if (action.kind === 'delete-folder') {
      const { folder } = action;
      const count = requestCount(folder);
      const ok = await confirm({
        title: `Delete "${folder.name}" and ${plural(count, 'request', 'requests')}?`,
        text: 'The folder, the folders inside it and their requests disappear for everyone in this workspace.',
        confirm: 'Delete folder',
        kind: 'danger',
      });
      if (!ok) return;
      await attempt(async () => {
        await savedRequests.deleteFolder(workspaceId, folder.id);
        if (doc.opened && containsRequest(folder, doc.opened.id)) {
          doc.detach();
          return 'Deleted. Your draft is still open, unsaved.';
        }
        return 'Deleted';
      });
      return;
    }
    setPending(action);
  }

  const close = () => setPending(null);
  let dialog: ReactNode = null;

  if (pending?.kind === 'new-collection') {
    dialog = (
      <NameDrawer
        title="New collection" label="Collection name" initial="" confirm="Create collection" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => { await savedRequests.createFolder(workspaceId, null, name); return 'Created'; })}
      />
    );
  } else if (pending?.kind === 'new-folder') {
    const parent = pending.folder;
    dialog = (
      <NameDrawer
        title={`New folder in ${parent.name}`} label="Folder name" initial="" confirm="Create folder" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => { await savedRequests.createFolder(workspaceId, parent.id, name); return 'Created'; })}
      />
    );
  } else if (pending?.kind === 'rename-folder') {
    const folder = pending.folder;
    dialog = (
      <NameDrawer
        title="Rename folder" label="Folder name" initial={folder.name} confirm="Rename" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => { await savedRequests.renameFolder(workspaceId, folder.id, name); })}
      />
    );
  } else if (pending?.kind === 'rename-request') {
    const { request } = pending;
    dialog = (
      <NameDrawer
        title="Rename request" label="Name" initial={request.name} confirm="Rename" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => {
          await savedRequests.rename(workspaceId, request.id, name);
          if (doc.opened?.id === request.id) doc.patchOpened({ name });
        })}
      />
    );
  } else if (pending?.kind === 'duplicate-request') {
    const { request } = pending;
    const names = tree?.requests.filter((r) => r.folderId === request.folderId).map((r) => r.name) ?? [];
    dialog = (
      <NameDrawer
        title="Duplicate request" label="Name of the copy" initial={copyName(request.name, names)} confirm="Duplicate" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => { await savedRequests.duplicate(workspaceId, request.id, name); return 'Duplicated'; })}
      />
    );
  } else if (pending?.kind === 'move-request' && tree) {
    const { request } = pending;
    dialog = (
      <MoveDrawer
        folders={folderOptions(tree)} currentId={request.folderId} busy={busy} onClose={close}
        onSubmit={(folderId) => void attempt(async () => {
          await savedRequests.move(workspaceId, request.id, folderId);
          if (doc.opened?.id === request.id) doc.patchOpened({ folderId });
          return 'Moved';
        })}
      />
    );
  }

  return { run: (action) => void run(action), dialog };
}

