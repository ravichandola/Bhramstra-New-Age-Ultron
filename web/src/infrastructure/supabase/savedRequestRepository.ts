import { savedRequestContentSchema, scanPayloadForSecrets } from '@bhramastra/api-contracts';
import type { SavedRequestRepository } from '../../application/ports';
import type { OpenedRequest, SaveOutcome } from '../../domain/savedRequests';
import { check, type ClientProvider } from './client';

type OpenedRow = Omit<OpenedRequest, 'content'> & { content: unknown };

/** Content this Console cannot read (a newer format, or damaged) opens as null instead of failing the whole page. */
function opened(row: OpenedRow): OpenedRequest {
  const parsed = savedRequestContentSchema.safeParse(row.content);
  return { ...row, content: parsed.success ? parsed.data : null };
}

function assertNoSecrets(content: unknown): void {
  const result = scanPayloadForSecrets(content, { source: 'request' });
  if (!result.allowed) throw new Error(result.findings.find((f) => f.action === 'block')?.message ?? 'Blocked possible secret.');
}

export function supabaseSavedRequestRepository(db: ClientProvider): SavedRequestRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;

  return {
    tree: (workspaceId) => rpc('api_saved_tree', { p_workspace: workspaceId }),
    createFolder: (workspaceId, parentId, name) => rpc('api_create_folder', { p_workspace: workspaceId, p_parent: parentId, p_name: name }),
    async renameFolder(workspaceId, id, name) {
      await rpc('api_rename_folder', { p_workspace: workspaceId, p_id: id, p_name: name });
    },
    deleteFolder: (workspaceId, id) => rpc('api_delete_folder', { p_workspace: workspaceId, p_id: id }),
    async open(workspaceId, id, revision) {
      return opened(await rpc<OpenedRow>('api_open_request', { p_workspace: workspaceId, p_id: id, p_revision: revision ?? null }));
    },
    async create(workspaceId, folderId, name, content) {
      assertNoSecrets(content);
      return opened(await rpc<OpenedRow>('api_create_request', { p_workspace: workspaceId, p_folder: folderId, p_name: name, p_content: content }));
    },
    async save(workspaceId, id, content, expectedRevision): Promise<SaveOutcome> {
      assertNoSecrets(content);
      const result = await rpc<{ status: 'saved' | 'unchanged' | 'conflict'; request?: OpenedRow; head?: OpenedRow }>('api_save_request', {
        p_workspace: workspaceId, p_id: id, p_content: content, p_expected_revision: expectedRevision,
      });
      if (result.status === 'conflict' && result.head) return { status: 'conflict', head: opened(result.head) };
      if (result.request && (result.status === 'saved' || result.status === 'unchanged')) {
        return { status: result.status, request: opened(result.request) };
      }
      throw new Error('Something went wrong on the server. Try again in a moment.');
    },
    async rename(workspaceId, id, name) {
      await rpc('api_rename_request', { p_workspace: workspaceId, p_id: id, p_name: name });
    },
    async move(workspaceId, id, folderId) {
      await rpc('api_move_request', { p_workspace: workspaceId, p_id: id, p_folder: folderId });
    },
    async duplicate(workspaceId, id, name) {
      return opened(await rpc<OpenedRow>('api_duplicate_request', { p_workspace: workspaceId, p_id: id, p_name: name }));
    },
    async remove(workspaceId, id) {
      await rpc('api_delete_request', { p_workspace: workspaceId, p_id: id });
    },
    async revisions(workspaceId, id, before) {
      return (await rpc<Awaited<ReturnType<SavedRequestRepository['revisions']>> | null>('api_request_revisions', {
        p_workspace: workspaceId, p_id: id, p_before: before ?? null,
      })) ?? [];
    },
  };
}
