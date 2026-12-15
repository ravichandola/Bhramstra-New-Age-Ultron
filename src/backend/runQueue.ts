import type { QueuedRun, RunQueue } from '../features/regression/webRunner';
import { supabase } from './supabase';

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}

/** A server without API runs does not know `p_kinds`; browser runs must keep working against it. */
async function claim(workspaceId: string): Promise<unknown> {
  try {
    return await call('claim_run_request', { p_workspace: workspaceId, p_kinds: ['ui', 'api'] });
  } catch (cause) {
    if ((cause as { code?: string }).code !== 'PGRST202') throw cause;
    return call('claim_run_request', { p_workspace: workspaceId });
  }
}

/** The run queue of the workspace, for the signed-in person only (see the run_requests migration). */
export const supabaseRunQueue: RunQueue = {
  claim: async (workspaceId) => (await claim(workspaceId)) as QueuedRun | null,
  progress: async (workspaceId, id, done, total) =>
    (await call('update_run_request', { p_workspace: workspaceId, p_id: id, p_done: done, p_total: total })) === true,
  finish: async (workspaceId, id, end) => {
    await call('finish_run_request', { p_workspace: workspaceId, p_id: id, p_status: end.status, p_run_id: end.runId ?? null, p_message: end.message ?? null });
  },
};
