import { useEffect } from 'react';
import { supabaseRunQueue } from '../../backend/runQueue';
import { notify } from '../../shared/confirm';
import { useBlockStore, readyBlocks } from '../../store/useBlockStore';
import { useElementStore } from '../../store/useElementStore';
import { useRegressionStore } from '../../store/useRegressionStore';
import { useSuiteStore } from '../../store/useSuiteStore';
import { useSyncStore } from '../../store/useSyncStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { createPreparer } from './preparer';
import { createRunPickup } from './runPickup';
import { createWebRunner, type LocalRunner, type RunQueue } from './webRunner';

/** The panel's own run button, driven from a queued request: same stores, same companion, same sharing. */
export const panelRunner: LocalRunner = {
  busy: () => ['starting', 'running', 'stopping'].includes(useRegressionStore.getState().phase),

  async start(job) {
    // The request may name a suite or test case that was shared a moment ago.
    await useSyncStore.getState().syncNow();
    await Promise.all([useTestCaseStore.getState().loadAll(), useSuiteStore.getState().load(), useElementStore.getState().load(), useBlockStore.getState().load()]);
    const previous = useSuiteStore.getState().suite?.id;
    if (!useSuiteStore.getState().suites.some((s) => s.id === job.suiteId)) {
      return 'This suite has not reached the side panel yet. Wait a moment and run it again.';
    }
    useSuiteStore.getState().select(job.suiteId);
    useRegressionStore.setState({ phase: 'idle', runId: null, error: null });
    await useRegressionStore.getState().start({
      workers: job.workers ?? 1,
      ...(job.testCaseIds ? { only: new Set(job.testCaseIds) } : {}),
      prepare: createPreparer({ elements: useElementStore.getState().elements, blocks: readyBlocks(useBlockStore.getState().blocks) }),
      // A username and password typed for another suite's app must never be sent to this one.
      ...(previous === job.suiteId ? {} : { credentials: { username: '', password: '' } }),
    });
    const { runId, error } = useRegressionStore.getState();
    if (!runId) return error?.message ?? 'The run could not start.';
    notify(`Running "${job.suiteName}", as asked in the Admin Console.`);
    return null;
  },

  progress() {
    const { phase, statuses } = useRegressionStore.getState();
    const all = Object.values(statuses);
    return {
      running: phase === 'running' || phase === 'stopping',
      done: all.filter((s) => s !== 'queued' && s !== 'running').length,
      total: all.length,
    };
  },

  end() {
    const { runId, error } = useRegressionStore.getState();
    if (error) return { status: 'error', message: error.message, ...(runId ? { runId } : {}) };
    const run = useSuiteStore.getState().runs.find((r) => r.id === runId);
    if (!run) return { status: 'error', message: 'The result of this run was not saved.' };
    return { status: run.outcome === 'stopped' ? 'cancelled' : 'finished', runId: run.id };
  },

  stop: () => useRegressionStore.getState().stop(),
};

/**
 * While the side panel is open on a workspace, pick up the runs this person asked for in the console.
 * It asks when the panel opens, becomes visible or comes back online, and when a push says a run was queued
 * or cancelled; see runPickup for when else it asks.
 */
export function useWebRuns(workspaceId: string | null, queue: RunQueue = supabaseRunQueue): void {
  useEffect(() => {
    if (!workspaceId) return;
    const runner = createWebRunner({ workspaceId, queue, local: panelRunner });
    const pickup = createRunPickup({ tick: () => runner.tick(), visible: () => document.visibilityState === 'visible' });
    const onVisible = () => {
      if (document.visibilityState === 'visible') pickup.wake();
    };
    const onOnline = () => pickup.wake();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    pickup.wake();
    // With push, nothing is asked while nothing is queued; the channel joining asks once for what it missed.
    const leave = queue.listen?.(workspaceId, { onSignal: () => pickup.wake(), onStatus: (ok) => pickup.setPush(ok) });
    return () => {
      leave?.();
      pickup.stop();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [workspaceId, queue]);
}
