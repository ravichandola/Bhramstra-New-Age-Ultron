import type { RealtimeChannel } from '@supabase/supabase-js';
import { runQueueTopic, type QueuedRun, type RunQueue } from '../features/regression/webRunner';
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

  /**
   * Joins the person's private run channel (the run_request_push migration). It hears the queue's broadcasts,
   * and is present there so the Admin Console can say the side panel is listening.
   */
  listen(workspaceId, { onSignal, onStatus }) {
    let left = false;
    let channel: RealtimeChannel | null = null;
    const report = (ok: boolean) => {
      if (!left) onStatus(ok);
    };

    void (async () => {
      const sb = supabase();
      const userId = (await sb.auth.getSession()).data.session?.user.id;
      if (left) return;
      if (!userId) return report(false);
      // A private channel is authorised with the person's token.
      await sb.realtime.setAuth();
      if (left) return;
      const joined: RealtimeChannel = sb
        .channel(runQueueTopic(workspaceId, userId), { config: { private: true, presence: { key: 'side-panel' } } })
        .on('broadcast', { event: 'run_request' }, () => {
          if (!left) onSignal();
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            report(true);
            void joined.track({ since: new Date().toISOString() }).catch(() => undefined);
          } else {
            // CHANNEL_ERROR (no policy yet, token refused), TIMED_OUT or CLOSED: the fallback poll takes over.
            report(false);
          }
        });
      channel = joined;
    })().catch(() => report(false));

    return () => {
      left = true;
      if (channel) void supabase().removeChannel(channel);
    };
  },
};
