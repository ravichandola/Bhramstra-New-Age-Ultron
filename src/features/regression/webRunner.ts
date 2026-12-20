import type { TickOutcome } from './runPickup';

/**
 * Runs the suites a person asked for in the Admin Console (docs/web-runs-design.md). No chrome, Supabase or
 * store imports: the queue and the local runner are handed in (see useWebRuns).
 */

export interface QueuedRun {
  id: string;
  suiteId: string;
  suiteName: string;
  workers?: number;
  /** Null runs the whole suite. */
  testCaseIds: string[] | null;
}

export type QueuedRunEnd = { status: 'finished' | 'error' | 'cancelled'; runId?: string; message?: string };

export interface RunQueue {
  claim(workspaceId: string): Promise<QueuedRun | null>;
  /** True when the run should stop. */
  progress(workspaceId: string, id: string, done: number, total: number): Promise<boolean>;
  finish(workspaceId: string, id: string, end: QueuedRunEnd): Promise<void>;
  /**
   * Push, when the server offers it: `onSignal` when a run is queued or cancelled, `onStatus(true)` once the
   * channel has joined and `onStatus(false)` when it fails or drops. Returns a function that leaves it.
   */
  listen?(workspaceId: string, handlers: RunQueueHandlers): () => void;
}

export interface RunQueueHandlers {
  onSignal(): void;
  onStatus(ok: boolean): void;
}

/** The private Realtime topic of one person's run queue in a workspace (see the run_request_push migration). */
export const runQueueTopic = (workspaceId: string, userId: string): string => `runs:${workspaceId}:${userId}`.toLowerCase();

export interface LocalRunner {
  /** A run is going, whoever started it. */
  busy(): boolean;
  /** Gets ready and starts. Returns why it could not, or null. */
  start(job: QueuedRun): Promise<string | null>;
  progress(): { running: boolean; done: number; total: number };
  /** How the last run ended. */
  end(): QueuedRunEnd;
  stop(): Promise<void>;
}

export function createWebRunner({ workspaceId, queue, local }: { workspaceId: string; queue: RunQueue; local: LocalRunner }) {
  let current: string | null = null;
  /** An end that could not be reported yet. */
  let unsent: { id: string; end: QueuedRunEnd } | null = null;
  let working = false;

  const report = async (id: string, end: QueuedRunEnd) => {
    unsent = { id, end };
    await queue.finish(workspaceId, id, end);
    unsent = null;
  };

  const step = async (): Promise<TickOutcome> => {
    if (unsent) {
      await report(unsent.id, unsent.end);
      return 'active';
    }
    if (current) {
      const { running, done, total } = local.progress();
      if (running) {
        if (await queue.progress(workspaceId, current, done, total)) await local.stop();
        return 'active';
      }
      const id = current;
      current = null;
      await report(id, local.end());
      // Look for the next request soon rather than waiting for a wake.
      return 'active';
    }
    // The panel's own run: nothing to ask the server, but look again when it ends.
    if (local.busy()) return 'active';
    const job = await queue.claim(workspaceId);
    if (!job) return 'idle';
    let problem: string | null;
    try {
      problem = await local.start(job);
    } catch (err) {
      problem = err instanceof Error ? err.message : 'The run could not start.';
    }
    if (problem) {
      await report(job.id, { status: 'error', message: problem });
      return 'active';
    }
    current = job.id;
    return 'active';
  };

  return {
    /**
     * Never throws. Says whether to look again soon ('active'), wait for a wake ('idle'), or back off ('error').
     * While a run is going, or its end is not yet reported, an error still says 'active': the request expires
     * after 2 minutes without word from the panel, so these must not wait behind the backoff.
     */
    async tick(): Promise<TickOutcome> {
      if (working) return 'active';
      working = true;
      try {
        return await step();
      } catch {
        return current || unsent ? 'active' : 'error';
      } finally {
        working = false;
      }
    },
  };
}
