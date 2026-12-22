import { toPostmanCollection, type PostmanExportFolder, type PostmanExportRequest } from '@bhramastra/api-core';
import { useState, type ReactNode } from 'react';
import { useServices } from '../../application/services';
import { containsRequest, copyName, folderOptions, requestCount, type FolderNode, type OpenedRequest, type SavedTree } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { message } from '../../shared/useLoad';
import { downloadJsonFile, ExportCollectionDrawer, exportFileName } from './ExportCollectionDrawer';
import { MoveDrawer, NameDrawer } from './NameDrawer';
import type { PanelAction } from './SavedRequestsPanel';

export interface SavedActionsDocument {
  tree: { data: SavedTree | null; reload: () => void | Promise<void> };
  opened: OpenedRequest | null;
  detach: (requestId?: string) => void;
  patchOpened: (patch: Partial<Pick<OpenedRequest, 'name' | 'folderId'>>, requestId?: string) => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function collectSubtree(node: FolderNode): { folders: PostmanExportFolder[]; requestIds: Array<{ id: string; folderId: string; name: string }> } {
  const folders: PostmanExportFolder[] = [{ id: node.id, parentId: node.parentId, name: node.name }];
  const requestIds = node.requests.map((r) => ({ id: r.id, folderId: r.folderId, name: r.name }));
  for (const child of node.folders) {
    const sub = collectSubtree(child);
    folders.push(...sub.folders);
    requestIds.push(...sub.requestIds);
  }
  return { folders, requestIds };
}

/** Runs what a row's menu asks for: a drawer for names, moves, and exports; a confirmation for deletes. */
export function useSavedActions(workspaceId: string, doc: SavedActionsDocument): { run: (action: PanelAction) => void; dialog: ReactNode } {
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
        doc.detach(request.id);
        return doc.opened?.id === request.id ? 'Deleted. Your draft is still open, unsaved.' : 'Deleted';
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
        const walkDetach = (node: FolderNode) => {
          for (const r of node.requests) doc.detach(r.id);
          for (const child of node.folders) walkDetach(child);
        };
        walkDetach(folder);
        if (doc.opened && containsRequest(folder, doc.opened.id)) {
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
  } else if (pending?.kind === 'export-folder') {
    const folder = pending.folder;
    const total = requestCount(folder);
    dialog = (
      <ExportCollectionDrawer
        folderName={folder.name}
        requestCount={total}
        busy={busy}
        onClose={close}
        onExport={(format) => void attempt(async () => {
          const { folders, requestIds } = collectSubtree(folder);
          const loaded: PostmanExportRequest[] = [];
          let skipped = 0;
          for (const entry of requestIds) {
            const full = await savedRequests.open(workspaceId, entry.id);
            if (!full.content) {
              skipped += 1;
              continue;
            }
            loaded.push({ id: full.id, folderId: entry.folderId, name: entry.name, content: full.content });
          }
          if (loaded.length === 0) {
            throw new Error('None of the requests in this folder can be exported by this Console.');
          }
          const exported = toPostmanCollection({ name: folder.name, rootFolderId: folder.id, folders, requests: loaded });
          downloadJsonFile(exportFileName(folder.name, format), exported);
          if (skipped > 0) {
            return `Exported ${plural(loaded.length, 'request', 'requests')}; skipped ${skipped} saved by a newer Console.`;
          }
          return `Exported ${plural(loaded.length, 'request', 'requests')} as Postman v2.1 JSON.`;
        })}
      />
    );
  } else if (pending?.kind === 'rename-request') {
    const { request } = pending;
    dialog = (
      <NameDrawer
        title="Rename request" label="Name" initial={request.name} confirm="Rename" busy={busy} onClose={close}
        onSubmit={(name) => void attempt(async () => {
          await savedRequests.rename(workspaceId, request.id, name);
          doc.patchOpened({ name }, request.id);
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
          doc.patchOpened({ folderId }, request.id);
          return 'Moved';
        })}
      />
    );
  }

  return { run: (action) => void run(action), dialog };
}

