import type { EvidenceRepository } from '../../application/ports';
import { check, type ClientProvider } from './client';

export function supabaseEvidenceRepository(db: ClientProvider): EvidenceRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;
  return {
    operations: (workspaceId) => rpc('api_operations_list', { p_workspace: workspaceId, p_spec_revision: null }),
    links: (workspaceId, stepRef) => rpc('api_evidence_links_list', { p_workspace: workspaceId, p_step_ref: stepRef ?? null }),
    confirm: (workspaceId, input) => rpc('api_confirm_evidence_link', {
      p_workspace: workspaceId, p_operation: input.operationId, p_step_ref: input.stepRef,
      p_confidence: input.confidence, p_reason: input.reason, p_request: input.requestId ?? null,
    }),
    async remove(workspaceId, linkId) {
      await rpc('api_remove_evidence_link', { p_workspace: workspaceId, p_id: linkId });
    },
    coverage: (workspaceId) => rpc('api_evidence_coverage', { p_workspace: workspaceId }),
  };
}
