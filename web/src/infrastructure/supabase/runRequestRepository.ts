import type { RunRequestRepository } from '../../application/ports';
import type { RunQueueView } from '../../domain/runRequests';
import { check, type ClientProvider } from './client';

export function supabaseRunRequestRepository(db: ClientProvider): RunRequestRepository {
  return {
    async queue(workspaceId) {
      return check(await db().rpc('run_queue', { p_workspace: workspaceId })) as RunQueueView;
    },

    async request(workspaceId, suiteId, testCaseIds, workers) {
      check(await db().rpc('request_suite_run', { p_workspace: workspaceId, p_suite_id: suiteId, p_test_case_ids: testCaseIds, p_workers: workers }));
    },

    async requestApi(workspaceId, suiteId, allowWrites) {
      check(await db().rpc('request_api_run', { p_workspace: workspaceId, p_suite_id: suiteId, p_allow_writes: allowWrites }));
    },

    async cancel(workspaceId, id) {
      check(await db().rpc('cancel_run_request', { p_workspace: workspaceId, p_id: id }));
    },
  };
}
