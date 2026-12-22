import type { HistoryRepository } from '../../application/ports';
import type { OpenedHistoryEntry, SharedHistoryEntry } from '../../domain/apiHistory';
import { HISTORY_PAGE } from '../../domain/apiHistory';
import { check, type ClientProvider } from './client';

export function supabaseHistoryRepository(db: ClientProvider): HistoryRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;

  return {
    async settings(workspaceId) {
      const row = await rpc<{ retentionDays?: number } | null>('api_history_settings', { p_workspace: workspaceId });
      return { retentionDays: row?.retentionDays ?? 0 };
    },
    async list(workspaceId, before) {
      const rows = await rpc<SharedHistoryEntry[] | null>('api_history_list', {
        p_workspace: workspaceId, p_before: before ?? null, p_limit: HISTORY_PAGE,
      });
      return rows ?? [];
    },
    async get(workspaceId, id) {
      return rpc<OpenedHistoryEntry>('api_history_get', { p_workspace: workspaceId, p_id: id });
    },
    async share(workspaceId, input) {
      return rpc<{ id: string }>('api_history_share', {
        p_workspace: workspaceId,
        p_content: input.content,
        p_status: input.status,
        p_timings: input.timings,
        p_runner: input.runner,
        p_include_body: input.body !== undefined,
        p_body_ref: input.body ?? null,
      });
    },
    async remove(workspaceId, id) {
      await rpc('api_history_delete', { p_workspace: workspaceId, p_id: id });
    },
  };
}
