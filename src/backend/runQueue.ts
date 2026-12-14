import type { QueuedRun, RunQueue } from '../features/regression/webRunner';
import { supabase } from './supabase';

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

/** The run queue of the workspace, for the signed-in person only (see the run_requests migration). */
export const supabaseRunQueue: RunQueue = {
  claim: async (workspaceId) => (await call('claim_run_request', { p_workspace: workspaceId })) as QueuedRun | null,
  progress: async (workspaceId, id, done, total) =>
    (await call('update_run_request', { p_workspace: workspaceId, p_id: id, p_done: done, p_total: total })) === true,
  finish: async (workspaceId, id, end) => {
    await call('finish_run_request', { p_workspace: workspaceId, p_id: id, p_status: end.status, p_run_id: end.runId ?? null, p_message: end.message ?? null });
  },
};
