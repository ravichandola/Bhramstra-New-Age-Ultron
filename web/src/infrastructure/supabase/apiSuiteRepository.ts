import type { ApiSuiteRepository } from '../../application/ports';
import type { SharedApiSuite } from '../../domain/apiSuites';
import { check, type ClientProvider } from './client';

export function supabaseApiSuiteRepository(db: ClientProvider): ApiSuiteRepository {
  return {
    async list(workspaceId) {
      return (check(await db().rpc('api_suites', { p_workspace: workspaceId })) as SharedApiSuite[] | null) ?? [];
    },
    async remove(workspaceId, id) {
      check(await db().rpc('delete_api_suite', { p_workspace: workspaceId, p_id: id }));
    },
  };
}
