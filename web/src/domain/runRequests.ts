/** The runs a person asked for from this console. */

/** The most tests of one run that can go at the same time. The database and the companion enforce it. */
export const MAX_PARALLEL = 8;

/** A typed number kept between 2 and what makes sense for this many tests. */
export const parallelCount = (wanted: number, tests: number): number =>
  Math.max(2, Math.min(MAX_PARALLEL, tests, Math.floor(wanted) || 2));

export interface RunRequest {
  id: string;
  suiteId: string;
  suiteName: string;
  workers: number;
  /** Null for the whole suite. */
  testCaseIds: string[] | null;
  status: 'queued' | 'running' | 'finished' | 'error' | 'cancelled';
  cancelRequested: boolean;
  done: number;
  total: number;
  /** The shared run, once there is one: its report. */
  runId: string | null;
  /** Why it could not run. */
  message: string | null;
  createdAt: string;
}

export interface RunQueueView {
  /** Null when the person's extension never asked for work here. */
  runnerSeenSecondsAgo: number | null;
  requests: RunRequest[];
}

/**
 * A side panel that cannot get push messages asks every 30 s (60 s while hidden, plus up to 20% spread), so
 * 90 s without it means it is closed. One that gets push messages asks only when there is work, so it is
 * listening when its presence on the run channel says so (`live`).
 */
export const LISTENING_SECONDS = 90;
export const isListening = (view: RunQueueView, live = false): boolean =>
  live || (view.runnerSeenSecondsAgo !== null && view.runnerSeenSecondsAgo < LISTENING_SECONDS);

/** The private Realtime topic of one person's run queue; the side panel joins the same one. */
export const runQueueTopic = (workspaceId: string, userId: string): string => `runs:${workspaceId}:${userId}`.toLowerCase();

export const isActive = (request: RunRequest): boolean => request.status === 'queued' || request.status === 'running';
