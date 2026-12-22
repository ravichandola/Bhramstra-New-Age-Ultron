import type { ApiRunRepository } from '../../application/ports';
import type { ApiRun, ApiRunComparison, ApiRunDetail, ApiRunEvent } from '../../domain/apiRuns';
import { check, type ClientProvider } from './client';

export function supabaseApiRunRepository(db: ClientProvider): ApiRunRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;
  return {
    async start(workspaceId, input) {
      return rpc<ApiRun & { deduplicated: boolean }>('api_run_start', {
        p_workspace: workspaceId, p_suite: input.suiteId, p_revision: input.revision, p_environment: input.environmentId ?? null,
        p_runner: input.runner, p_idempotency_key: input.idempotencyKey,
      });
    },
    async list(workspaceId, suiteId, before) {
      return (await rpc<ApiRun[] | null>('api_run_list', { p_workspace: workspaceId, p_suite: suiteId ?? null, p_before: before ?? null })) ?? [];
    },
    async open(workspaceId, runId) {
      return rpc<ApiRunDetail>('api_run_open', { p_workspace: workspaceId, p_run: runId });
    },
    async eventsAfter(workspaceId, runId, afterSeq) {
      return rpc<{ run: ApiRun; events: ApiRunEvent[] }>('api_run_events_after', { p_workspace: workspaceId, p_run: runId, p_after_seq: afterSeq });
    },
    async cancel(workspaceId, runId) {
      return rpc<ApiRun>('api_run_cancel', { p_workspace: workspaceId, p_run: runId });
    },
    async compare(workspaceId, runId) {
      return rpc<ApiRunComparison>('api_run_compare', { p_workspace: workspaceId, p_run: runId });
    },
  };
}
