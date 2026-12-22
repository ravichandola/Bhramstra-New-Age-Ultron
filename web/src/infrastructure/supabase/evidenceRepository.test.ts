import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseEvidenceRepository } from './evidenceRepository';

function repo(data: unknown = null, error: { message: string } | null = null) {
  const rpc = vi.fn(async (..._args: unknown[]) => ({ data, error }));
  return { rpc, repo: supabaseEvidenceRepository(() => ({ rpc }) as unknown as SupabaseClient) };
}

describe('evidence repository', () => {
  it('calls each function with the names the database expects', async () => {
    const { rpc, repo: r } = repo();
    await r.operations('w');
    await r.links('w');
    await r.links('w', 's1');
    await r.confirm('w', { operationId: 'o', stepRef: 's1', confidence: 0.9, reason: 'why' });
    await r.remove('w', 'l');
    await r.coverage('w');
    expect(rpc.mock.calls).toEqual([
      ['api_operations_list', { p_workspace: 'w', p_spec_revision: null }],
      ['api_evidence_links_list', { p_workspace: 'w', p_step_ref: null }],
      ['api_evidence_links_list', { p_workspace: 'w', p_step_ref: 's1' }],
      ['api_confirm_evidence_link', { p_workspace: 'w', p_operation: 'o', p_step_ref: 's1', p_confidence: 0.9, p_reason: 'why', p_request: null }],
      ['api_remove_evidence_link', { p_workspace: 'w', p_id: 'l' }],
      ['api_evidence_coverage', { p_workspace: 'w' }],
    ]);
  });
  it('turns a database error into a thrown message', async () => {
    const { repo: r } = repo(null, { message: 'API Workbench is disabled for this workspace.' });
    await expect(r.coverage('w')).rejects.toThrow();
  });
});
