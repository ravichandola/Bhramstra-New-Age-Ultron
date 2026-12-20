import type { RealtimeChannel } from '@supabase/supabase-js';
import type { RunRequestRepository } from '../../application/ports';
import { runQueueTopic, type RunQueueView } from '../../domain/runRequests';
import { check, type ClientProvider } from './client';

export function supabaseRunRequestRepository(db: ClientProvider): RunRequestRepository {
  return {
    async queue(workspaceId) {
      return check(await db().rpc('run_queue', { p_workspace: workspaceId })) as RunQueueView;
    },

    async request(workspaceId, suiteId, testCaseIds, workers) {
      check(await db().rpc('request_suite_run', { p_workspace: workspaceId, p_suite_id: suiteId, p_test_case_ids: testCaseIds, p_workers: workers }));
    },

    async cancel(workspaceId, id) {
      check(await db().rpc('cancel_run_request', { p_workspace: workspaceId, p_id: id }));
    },

    // The side panel tracks presence on the person's private run channel (the run_request_push migration).
    watchRunner(workspaceId, onChange) {
      let left = false;
      let channel: RealtimeChannel | null = null;
      const say = (live: boolean) => {
        if (!left) onChange(live);
      };

      void (async () => {
        const sb = db();
        const userId = (await sb.auth.getSession()).data.session?.user.id;
        if (left || !userId) return;
        await sb.realtime.setAuth();
        if (left) return;
        const joined: RealtimeChannel = sb
          .channel(runQueueTopic(workspaceId, userId), { config: { private: true } })
          .on('presence', { event: 'sync' }, () => say(Object.keys(joined.presenceState()).length > 0))
          .subscribe((status) => {
            if (status !== 'SUBSCRIBED') say(false);
          });
        channel = joined;
      })().catch(() => say(false));

      return () => {
        left = true;
        if (channel) void db().removeChannel(channel);
      };
    },
  };
}
