/**
 * Runs the suites a person asked for in the Admin Console (docs/web-runs-design.md). No chrome, Supabase or
 * store imports: the queue and the local runner are handed in (see useWebRuns).
 */

export interface QueuedRun {
  id: string;
  suiteId: string;
  suiteName: string;
  workers?: number;
  /** Absent for an automation suite run by the companion. */
  kind?: 'ui' | 'api';
  /** For an API suite: also send the requests that change data. */
  allowWrites?: boolean;
  /** Null runs the whole suite. */
  testCaseIds: string[] | null;
}

export type QueuedRunEnd = { status: 'finished' | 'error' | 'cancelled'; runId?: string; message?: string };

export interface RunQueue {
  claim(workspaceId: string): Promise<QueuedRun | null>;
  /** True when the run should stop. */
  progress(workspaceId: string, id: string, done: number, total: number): Promise<boolean>;
  finish(workspaceId: string, id: string, end: QueuedRunEnd): Promise<void>;
}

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

  const step = async () => {
    if (unsent) return report(unsent.id, unsent.end);
    if (current) {
      const { running, done, total } = local.progress();
      if (running) {
        if (await queue.progress(workspaceId, current, done, total)) await local.stop();
        return;
      }
      const id = current;
      current = null;
      return report(id, local.end());
    }
    if (local.busy()) return;
    const job = await queue.claim(workspaceId);
    if (!job) return;
    let problem: string | null;
    try {
      problem = await local.start(job);
    } catch (err) {
      problem = err instanceof Error ? err.message : 'The run could not start.';
    }
    if (problem) return report(job.id, { status: 'error', message: problem });
    current = job.id;
  };

  return {
    /** Call every few seconds. Never throws: offline or a server without the queue just means nothing to do. */
    async tick(): Promise<void> {
      if (working) return;
      working = true;
      try {
        await step();
      } catch {
        // The next tick tries again.
      } finally {
        working = false;
      }
    },
  };
}
